import { Module } from '@nestjs/common';
import { LiveBusModule } from '../live/bus/live-bus.module.js';
import { NotificationController } from './controllers/notification.controller.js';
import { NoticeContext } from './notice-context.js';
import { NotificationRepository } from './notification.repository.js';
import { NotificationService } from './notification.service.js';

// Stored notifications: written by DomainEventService inside each action's transaction, read by their recipients.
// NoticeContext reads the names and recipients features put in what they emit.
@Module({
  imports: [LiveBusModule],
  controllers: [NotificationController],
  providers: [NotificationService, NotificationRepository, NoticeContext],
  exports: [NotificationService, NoticeContext],
})
export class NotificationModule {}
