import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AccountStatus,
  MembershipStatus,
  PlatformRole,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { z } from 'zod';
import type { recipientSchema } from './notification.schema.js';

export const notificationView = {
  id: true,
  kind: true,
  type: true,
  subjectType: true,
  subjectId: true,
  params: true,
  createdAt: true,
  readAt: true,
} satisfies Prisma.NotificationSelect;

export type NotificationView = Prisma.NotificationGetPayload<{
  select: typeof notificationView;
}>;

@Injectable()
export class NotificationRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  /** The active accounts a recipient stands for, read now: a later role change doesn't move old notifications. */
  async accountsFor(
    recipient: z.infer<typeof recipientSchema>,
  ): Promise<string[]> {
    if ('accountId' in recipient) {
      const account = await this.txHost.tx.account.findFirst({
        where: { id: recipient.accountId, status: AccountStatus.ACTIVE },
        select: { id: true },
      });
      return account ? [account.id] : [];
    }
    if ('organizationId' in recipient) {
      const members = await this.txHost.tx.organizationMembership.findMany({
        where: {
          organizationId: recipient.organizationId,
          status: MembershipStatus.ACTIVE,
          role: { in: recipient.roles },
          account: { status: AccountStatus.ACTIVE },
        },
        select: { accountId: true },
      });
      return members.map((m) => m.accountId);
    }
    const admins = await this.txHost.tx.account.findMany({
      where: {
        platformRole: PlatformRole.SYSTEM_ADMIN,
        status: AccountStatus.ACTIVE,
      },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  /** One row per recipient; a row already there for the same type and source is left alone (and not returned). */
  async createMany(
    rows: Prisma.NotificationCreateManyInput[],
  ): Promise<{ id: string; recipientId: string }[]> {
    if (rows.length === 0) return [];
    return this.txHost.tx.notification.createManyAndReturn({
      data: rows,
      skipDuplicates: true,
      select: { id: true, recipientId: true },
    });
  }

  findOwn(recipientId: string, id: string): Promise<NotificationView | null> {
    return this.txHost.tx.notification.findFirst({
      where: { id, recipientId },
      select: notificationView,
    });
  }

  /** The recipient's notifications created after a moment, oldest first: what a reconnecting stream missed. */
  findSince(recipientId: string, after: Date, limit = 50) {
    return this.txHost.tx.notification.findMany({
      where: { recipientId, createdAt: { gt: after } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: notificationView,
    });
  }

  async findMany(
    recipientId: string,
    page: { limit: number; offset: number; unread: boolean },
  ) {
    const where = { recipientId, ...(page.unread && { readAt: null }) };
    const [items, total] = await Promise.all([
      this.txHost.tx.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: notificationView,
      }),
      this.txHost.tx.notification.count({ where }),
    ]);
    return { items, total };
  }

  countUnread(recipientId: string): Promise<number> {
    return this.txHost.tx.notification.count({
      where: { recipientId, readAt: null },
    });
  }

  /** Marks one of the recipient's own notifications read; false when it isn't theirs. Read stays read. */
  async markRead(recipientId: string, id: string, at: Date): Promise<boolean> {
    const own = await this.txHost.tx.notification.findFirst({
      where: { id, recipientId },
      select: { readAt: true },
    });
    if (!own) return false;
    if (!own.readAt)
      await this.txHost.tx.notification.updateMany({
        where: { id, readAt: null },
        data: { readAt: at },
      });
    return true;
  }

  async markAllRead(recipientId: string, at: Date): Promise<void> {
    await this.txHost.tx.notification.updateMany({
      where: { recipientId, readAt: null },
      data: { readAt: at },
    });
  }
}
