import { Transactional } from '@nestjs-cls/transactional';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../../config/index.js';
import { ChainNetwork } from '../../../generated/prisma/enums.js';
import { AUDIT_CHAIN_DRIVER, type AuditChainDriver } from '../audit-chain.types.js';
import type { ActivityProofDto, AnchorBatchDto, ListAnchorBatchesQueryDto, ListAnchorBatchesResponseDto } from '../dto/anchor.dto.js';
import { AnchorRepository } from './anchor.repository.js';
import { LEAF_FORMAT_VERSION, leafHashOf, newSalt, privateDigestOf, publicDigestOf, publicFieldsOf } from './leaf.js';
import { merkleProof, merkleRoot } from './merkle.js';

// Entries younger than this wait for the next batch, so a transaction still committing is not raced.
const GRACE_MS = 60_000;
const BATCH_MAX = 1000;
const MAX_BACKOFF_MS = 60 * 60_000;

// Entries whose fields are shown publicly with their proof (2026-11-29): allocation approval, mission completion and
// a confirmed donation. Every other entry is anchored too, but only its leaf hash ever leaves the backend.
export const PUBLIC_ANCHOR_ACTIONS = new Set(['ASSIGNMENT_ACCEPTED', 'MISSION_COMPLETED', 'DONATION_CONFIRMED']);

type Batch = NonNullable<Awaited<ReturnType<AnchorRepository['findInFlight']>>>;

@Injectable()
export class AnchorService {
  private readonly logger = new Logger(AnchorService.name);
  private readonly intervalMs: number;

  constructor(
    private readonly repository: AnchorRepository,
    @Inject(AUDIT_CHAIN_DRIVER) private readonly chain: AuditChainDriver,
    config: ConfigService<Env, true>,
  ) {
    this.intervalMs = config.get('AUDIT_ANCHOR_INTERVAL_MS', { infer: true });
  }

  /**
   * One step of the worker: confirm or retry the batch in flight; otherwise, once the interval has passed, build
   * the next batch from unanchored entries and send it. Never throws: a failure is recorded and retried later.
   */
  async tick(now = new Date()): Promise<void> {
    const inFlight = await this.repository.findInFlight(this.chain.contractAddress);
    if (inFlight) {
      if (inFlight.nextAttemptAt > now) return;
      await this.advance(inFlight, now);
      return;
    }

    // A full batch means a backlog (the first run, or a long outage): drain it without waiting the interval.
    const latest = await this.repository.findLatest(this.chain.contractAddress);
    if (latest && latest.leafCount < BATCH_MAX && latest.createdAt.getTime() > now.getTime() - this.intervalMs) return;

    const built = await this.build(now);
    if (built) await this.advance(built, now);
  }

  /** The public proof for one entry of an allowed kind; 404 for anything else, so private entries stay unlisted. */
  async proof(activityId: string): Promise<ActivityProofDto> {
    const activity = await this.repository.findActivityWithLeaf(z.uuid().parse(activityId));
    if (!activity || !PUBLIC_ANCHOR_ACTIONS.has(activity.action)) throw new NotFoundException('No public record with this id');

    const leaf = activity.anchorLeaf;
    const anchored = leaf?.batch.status === 'SUCCEEDED' ? leaf.batch : null;
    return {
      leafFormat: LEAF_FORMAT_VERSION,
      record: publicFieldsOf(activity) as ActivityProofDto['record'],
      privateDigest: leaf?.privateDigest ?? null,
      leafHash: leaf?.leafHash ?? null,
      anchor:
        leaf && anchored
          ? { ...this.toBatch(anchored), leafIndex: leaf.leafIndex, proof: merkleProof(await this.repository.leafHashes(anchored.id), leaf.leafIndex) }
          : null,
    };
  }

  async listBatches(query: ListAnchorBatchesQueryDto): Promise<ListAnchorBatchesResponseDto> {
    const { items, total } = await this.repository.listAnchored(query);
    return { items: items.map((batch) => this.toBatch(batch)), total, limit: query.limit, offset: query.offset };
  }

  // ── Building ──

  @Transactional()
  private async build(now: Date): Promise<Batch | null> {
    await this.repository.lockBuilder();
    // Under the lock: another instance may have just built one.
    if (await this.repository.findInFlight(this.chain.contractAddress)) return null;

    const entries = await this.repository.findUnanchored(new Date(now.getTime() - GRACE_MS), BATCH_MAX);
    if (entries.length === 0) return null;

    const leaves = entries.map((entry, leafIndex) => {
      const salt = newSalt();
      const privateDigest = privateDigestOf(entry, salt);
      return { activityId: entry.id, leafIndex, salt, privateDigest, leafHash: leafHashOf(publicDigestOf(publicFieldsOf(entry)), privateDigest) };
    });
    const number = await this.repository.nextNumber(this.chain.contractAddress);
    return this.repository.createBatch(
      { contractAddress: this.chain.contractAddress, number, root: merkleRoot(leaves.map((leaf) => leaf.leafHash)), leafCount: leaves.length },
      leaves,
    );
  }

  // ── Sending and confirming ──

  private async advance(batch: Batch, now: Date): Promise<void> {
    try {
      if (batch.chainTxHash) await this.confirm(batch, now);
      else await this.send(batch, now);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const delay = Math.min(this.intervalMs * 2 ** batch.attempts, MAX_BACKOFF_MS);
      this.logger.warn(`Anchor batch ${batch.number} attempt ${batch.attempts + 1} failed: ${message}`);
      await this.repository.markRetry(batch.id, message, new Date(now.getTime() + delay), false);
    }
  }

  private async send(batch: Batch, now: Date): Promise<void> {
    const result = await this.chain.anchor(batch.number, batch.root, batch.leafCount);
    switch (result.kind) {
      case 'SENT':
        await this.repository.markSent(batch.id, result.txHash);
        return;
      case 'ALREADY_ANCHORED':
        if (result.matches) {
          // An earlier attempt landed before its hash was saved.
          await this.repository.markAnchored(batch.id, now);
          this.logger.log(`Anchor batch ${batch.number} was already on-chain; marked anchored`);
          return;
        }
        // The number holds someone else's root: ours takes the next free number.
        await this.repository.renumber(batch.id, await this.chain.nextBatch());
        return;
      case 'OUT_OF_ORDER':
        await this.repository.renumber(batch.id, result.expected);
        return;
    }
  }

  private async confirm(batch: Batch, now: Date): Promise<void> {
    const status = await this.chain.receipt(batch.chainTxHash!);
    if (status === 'CONFIRMED') {
      await this.repository.markAnchored(batch.id, now);
      this.logger.log(`Anchored batch ${batch.number}: ${batch.leafCount} entries, root ${batch.root}`);
    } else if (status === 'FAILED') {
      // Reverted: nothing was stored, so the same batch is sent again.
      await this.repository.markRetry(batch.id, 'The anchor transaction reverted', now, true);
    }
  }

  private toBatch(batch: Batch): AnchorBatchDto {
    return {
      batchNumber: batch.number,
      root: batch.root,
      leafCount: batch.leafCount,
      contractAddress: batch.contractAddress,
      network: ChainNetwork.SEPOLIA,
      chainTxHash: batch.chainTxHash,
      anchoredAt: batch.anchoredAt!.toISOString(),
    };
  }
}
