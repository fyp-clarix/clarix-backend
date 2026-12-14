import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import type {
  ListNotificationsQueryDto,
  ListNotificationsResponseDto,
  NotificationDto,
  UnreadCountDto,
} from './dto/notification.dto.js';
import {
  type NotificationView,
  NotificationRepository,
} from './notification.repository.js';
import { notificationKinds, notifySpecSchema } from './notification.types.js';
import { LivePublisher } from '../live/bus/live-publisher.js';

export type NotifySpecInput = z.input<typeof notifySpecSchema>;

@Injectable()
export class NotificationService {
  constructor(
    private readonly repository: NotificationRepository,
    private readonly live: LivePublisher,
  ) {}

  /**
   * Writes the notifications of one event, in the caller's transaction: they commit or roll back with the
   * action. Each recipient group is expanded now, the actor is left out (unless the spec has includeActor), and a (recipient, type, source) that
   * already exists is not written again. Called by DomainEventService only.
   */
  async notify(
    specs: NotifySpecInput[],
    source: { actorId?: string | null; activityId?: string },
  ): Promise<number> {
    const rows: Prisma.NotificationCreateManyInput[] = [];
    for (const input of specs) {
      const spec = notifySpecSchema.parse(input);
      const sourceKey = source.activityId
        ? `activity:${source.activityId}`
        : spec.sourceKey;
      if (!sourceKey)
        throw new Error(
          `Notification ${spec.type} needs a sourceKey when no activity-log entry is written`,
        );

      const recipients = new Set(
        (
          await Promise.all(spec.to.map((r) => this.repository.accountsFor(r)))
        ).flat(),
      );
      if (source.actorId && !spec.includeActor) recipients.delete(source.actorId);
      for (const recipientId of recipients) {
        rows.push({
          recipientId,
          activityId: source.activityId ?? null,
          kind: notificationKinds[spec.type],
          type: spec.type,
          subjectType: spec.subjectType,
          subjectId: spec.subjectId,
          params: spec.params,
          sourceKey,
        });
      }
    }
    const created = await this.repository.createMany(rows);
    for (const { id, recipientId } of created) {
      this.live.queue({ type: 'notification', recipientId, notificationId: id });
    }
    return created.length;
  }

  /** One of the account's notifications and its unread count, for a live push; null when it isn't theirs. */
  async get(
    accountId: string,
    notificationId: string,
  ): Promise<{ notification: NotificationDto; unreadCount: number } | null> {
    const row = await this.repository.findOwn(accountId, notificationId);
    if (!row) return null;
    return {
      notification: toNotification(row),
      unreadCount: await this.repository.countUnread(accountId),
    };
  }

  /** What a reconnecting stream missed since a moment. */
  async since(accountId: string, after: Date): Promise<NotificationDto[]> {
    return (await this.repository.findSince(accountId, after)).map(
      toNotification,
    );
  }

  async list(
    accountId: string,
    query: ListNotificationsQueryDto,
  ): Promise<ListNotificationsResponseDto> {
    const [{ items, total }, unreadCount] = await Promise.all([
      this.repository.findMany(accountId, query),
      this.repository.countUnread(accountId),
    ]);
    return {
      items: items.map(toNotification),
      total,
      unreadCount,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async unreadCount(accountId: string): Promise<UnreadCountDto> {
    return { unreadCount: await this.repository.countUnread(accountId) };
  }

  /** Someone else's notification is 404, as if it didn't exist. */
  async markRead(accountId: string, notificationId: string): Promise<void> {
    if (
      !(await this.repository.markRead(
        accountId,
        z.uuid().parse(notificationId),
        new Date(),
      ))
    ) {
      throw new NotFoundException('Notification not found');
    }
    // The account's other tabs update their badge.
    this.live.queue({ type: 'unread', accountId });
  }

  async markAllRead(accountId: string): Promise<void> {
    await this.repository.markAllRead(accountId, new Date());
    this.live.queue({ type: 'unread', accountId });
  }
}

function toNotification(n: NotificationView): NotificationDto {
  return {
    id: n.id,
    kind: n.kind,
    type: n.type,
    subject: { type: n.subjectType, id: n.subjectId },
    params: n.params as Record<string, unknown>,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt?.toISOString() ?? null,
  };
}
