import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type {
  ActivityLogPage,
  RecordActivityLogInput,
} from './activity-log.types.js';

@Injectable()
export class ActivityLogRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  create(data: RecordActivityLogInput) {
    return this.txHost.tx.activityLog.create({ data });
  }

  findById(id: string) {
    return this.txHost.tx.activityLog.findUnique({ where: { id } });
  }

  findMany(where: Prisma.ActivityLogWhereInput, page: ActivityLogPage) {
    return this.txHost.tx.activityLog.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
      skip: page.offset,
    });
  }
}
