import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';

// Every column that holds a media key. Table and column names come only from this list, never from a
// request, which is what makes the raw SQL below safe.
export const MEDIA_TARGETS = {
  avatar: { table: 'Account', column: 'avatarKey' },
  logo: { table: 'Organization', column: 'logoKey' },
  cover: { table: 'Event', column: 'coverKey' },
  item: { table: 'OrganizationInventory', column: 'imageKey' },
} as const;

export type MediaTarget = keyof typeof MEDIA_TARGETS;

@Injectable()
export class MediaRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  /**
   * Sets the row's key and returns the one it replaced, in one statement with the row locked, so two
   * uploads at once can't both read the same old key and leave a file behind. undefined: no such row.
   */
  async swapKey(target: MediaTarget, id: string, key: string | null): Promise<{ previous: string | null } | undefined> {
    const { table, column } = MEDIA_TARGETS[target];
    const rows = await this.txHost.tx.$queryRawUnsafe<{ previous: string | null }[]>(
      `UPDATE "${table}" AS t SET "${column}" = $1
         FROM (SELECT "id", "${column}" AS previous FROM "${table}" WHERE "id" = $2::uuid FOR UPDATE) AS o
        WHERE t."id" = o."id"
        RETURNING o.previous`,
      key,
      id,
    );
    return rows[0];
  }
}
