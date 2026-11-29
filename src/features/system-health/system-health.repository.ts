import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { DeliveryStatus, ProviderMode, ProviderOrderStatus } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class SystemHealthRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  /** An anchor batch still not on-chain after failed attempts, created before the cutoff. */
  stalledAnchorBatches(before: Date): Promise<number> {
    return this.txHost.tx.anchorBatch.count({ where: { status: DeliveryStatus.PENDING, attempts: { gt: 0 }, createdAt: { lt: before } } });
  }

  /** Transak orders that failed before Transak ever knew them: the widget link was refused. */
  refusedTransakOrders(since: Date): Promise<number> {
    return this.txHost.tx.providerOrder.count({
      where: { provider: 'TRANSAK', mode: ProviderMode.SANDBOX, status: ProviderOrderStatus.FAILED, externalOrderRef: null, providerStatus: null, createdAt: { gte: since } },
    });
  }
}
