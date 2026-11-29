import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { LiveBusModule } from '../live/bus/live-bus.module.js';
import { NotificationModule } from '../notification/notification.module.js';
import { DomainEventService } from './domain-event.service.js';

// Imported by every feature that records what happened. Named apart from the disaster `event` feature.
@Module({
  imports: [ActivityLogModule, NotificationModule, LiveBusModule],
  providers: [DomainEventService],
  // NotificationModule for NoticeContext, which every emitter of notifications uses; LiveBusModule for the
  // workers' LivePublisher.scope.
  exports: [DomainEventService, NotificationModule, LiveBusModule],
})
export class DomainEventModule {}
