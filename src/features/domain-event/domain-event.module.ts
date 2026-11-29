import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { NotificationModule } from '../notification/notification.module.js';
import { DomainEventService } from './domain-event.service.js';

// Imported by every feature that records what happened. Named apart from the disaster `event` feature.
@Module({
  imports: [ActivityLogModule, NotificationModule],
  providers: [DomainEventService],
  // NotificationModule for NoticeContext, which every emitter of notifications uses.
  exports: [DomainEventService, NotificationModule],
})
export class DomainEventModule {}
