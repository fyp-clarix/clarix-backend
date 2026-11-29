import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { DeliveryStatus } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

// One lock for whoever builds batches, so two workers (two app instances) never number or fill one batch twice.
const BUILD_LOCK = 720_051;

export const activityForLeafSelect = {
  id: true,
  actorId: true,
  action: true,
  subjectType: true,
  subjectId: true,
  reason: true,
  safeBefore: true,
  safeAfter: true,
  correlationId: true,
  occurredAt: true,
} as const;

const batchSelect = {
  id: true,
  contractAddress: true,
  number: true,
  root: true,
  leafCount: true,
  status: true,
  chainTxHash: true,
  attempts: true,
  nextAttemptAt: true,
  createdAt: true,
  anchoredAt: true,
} as const;

export type NewLeaf = { activityId: string; leafIndex: number; salt: string; privateDigest: string; leafHash: string };

@Injectable()
export class AnchorRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  // ── Building ──

  async lockBuilder(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock(${BUILD_LOCK})`;
  }

  /** Entries not in any batch yet, older than the cutoff, in a fixed order. A late commit is simply found next time. */
  findUnanchored(before: Date, limit: number) {
    return this.txHost.tx.activityLog.findMany({
      where: { anchorLeaf: null, occurredAt: { lt: before } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: activityForLeafSelect,
    });
  }

  async nextNumber(contractAddress: string): Promise<number> {
    const last = await this.txHost.tx.anchorBatch.findFirst({ where: { contractAddress }, orderBy: { number: 'desc' }, select: { number: true } });
    return last ? last.number + 1 : 0;
  }

  async createBatch(batch: { contractAddress: string; number: number; root: string; leafCount: number }, leaves: NewLeaf[]) {
    const created = await this.txHost.tx.anchorBatch.create({ data: batch, select: batchSelect });
    await this.txHost.tx.anchorLeaf.createMany({ data: leaves.map((leaf) => ({ ...leaf, batchId: created.id })) });
    return created;
  }

  // ── The batch in flight ──

  /** The batch built but not yet confirmed, if any; only one is in flight, so numbers stay consecutive. */
  findInFlight(contractAddress: string) {
    return this.txHost.tx.anchorBatch.findFirst({ where: { contractAddress, status: DeliveryStatus.PENDING }, orderBy: { number: 'asc' }, select: batchSelect });
  }

  findLatest(contractAddress: string) {
    return this.txHost.tx.anchorBatch.findFirst({ where: { contractAddress }, orderBy: { number: 'desc' }, select: batchSelect });
  }

  async markSent(id: string, chainTxHash: string): Promise<void> {
    await this.txHost.tx.anchorBatch.update({ where: { id }, data: { chainTxHash, lastError: null } });
  }

  async markAnchored(id: string, at: Date): Promise<void> {
    await this.txHost.tx.anchorBatch.update({ where: { id }, data: { status: DeliveryStatus.SUCCEEDED, anchoredAt: at, lastError: null } });
  }

  /** Another anchor took this number: ours moves to the number the contract expects and is sent again. */
  async renumber(id: string, number: number): Promise<void> {
    await this.txHost.tx.anchorBatch.update({ where: { id }, data: { number, chainTxHash: null } });
  }

  /** A failed attempt: counted, its error kept (no secrets), and the next try pushed back. */
  async markRetry(id: string, error: string, nextAttemptAt: Date, clearTx: boolean): Promise<void> {
    await this.txHost.tx.anchorBatch.update({
      where: { id },
      data: { attempts: { increment: 1 }, lastError: error.slice(0, 500), nextAttemptAt, ...(clearTx && { chainTxHash: null }) },
    });
  }

  // ── Public reads ──

  findActivityWithLeaf(activityId: string) {
    return this.txHost.tx.activityLog.findUnique({
      where: { id: activityId },
      select: {
        ...activityForLeafSelect,
        anchorLeaf: { select: { leafIndex: true, salt: true, privateDigest: true, leafHash: true, batch: { select: batchSelect } } },
      },
    });
  }

  async leafHashes(batchId: string): Promise<string[]> {
    const leaves = await this.txHost.tx.anchorLeaf.findMany({ where: { batchId }, orderBy: { leafIndex: 'asc' }, select: { leafHash: true } });
    return leaves.map((leaf) => leaf.leafHash);
  }

  async listAnchored(page: { limit: number; offset: number }) {
    const where = { status: DeliveryStatus.SUCCEEDED };
    const [items, total] = await Promise.all([
      this.txHost.tx.anchorBatch.findMany({ where, orderBy: [{ anchoredAt: 'desc' }, { number: 'desc' }], take: page.limit, skip: page.offset, select: batchSelect }),
      this.txHost.tx.anchorBatch.count({ where }),
    ]);
    return { items, total };
  }
}
