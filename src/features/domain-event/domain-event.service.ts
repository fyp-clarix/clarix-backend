import { Injectable } from '@nestjs/common';
import type { ActivityLog } from '../../generated/prisma/client.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import type { RecordActivityLogInput } from '../activity-log/activity-log.types.js';
import {
  NotificationService,
  type NotifySpecInput,
} from '../notification/notification.service.js';

// What happened, as a feature reports it: its activity-log entry, who is told, or both. A feature defines them
// in its <feature>.activity-log.ts and <feature>.notification.ts files.
export type DomainEvent =
  | { log: RecordActivityLogInput; notify?: NotifySpecInput[] }
  // An event the activity log doesn't record (a health alert): each notification brings its own sourceKey.
  | { log?: undefined; actorId?: string; notify: NotifySpecInput[] };

/**
 * The one way features record what happened. Runs in the caller's transaction, so the action, its
 * activity-log entry and its notifications commit or roll back together, and none is written twice. A
 * failure here fails the action. Live updates (S8) are published from here later; until then, publishing
 * only after the commit is a known gap.
 */
@Injectable()
export class DomainEventService {
  constructor(
    private readonly activityLogService: ActivityLogService,
    private readonly notificationService: NotificationService,
  ) {}

  emit(event: {
    log: RecordActivityLogInput;
    notify?: NotifySpecInput[];
  }): Promise<ActivityLog>;
  
  emit(event: {
    log?: undefined;
    actorId?: string;
    notify: NotifySpecInput[];
  }): Promise<null>;

  async emit(event: DomainEvent): Promise<ActivityLog | null> {
    if (!event.log) {
      await this.notificationService.notify(event.notify, {
        actorId: event.actorId,
      });
      return null;
    }
    const entry = await this.activityLogService.record(event.log);
    if (event.notify?.length)
      await this.notificationService.notify(event.notify, {
        actorId: entry.actorId,
        activityId: entry.id,
      });
    return entry;
  }
}
