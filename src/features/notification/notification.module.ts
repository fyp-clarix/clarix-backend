import { Module } from '@nestjs/common';
import { NotificationController } from './controllers/notification.controller.js';
import { NotificationRepository } from './notification.repository.js';
import { NotificationService } from './notification.service.js';

// Stored notifications: written by DomainEventService inside each action's transaction, read by their recipients.
@Module({
  controllers: [NotificationController],
  providers: [NotificationService, NotificationRepository],
  exports: [NotificationService],
})
export class NotificationModule {}
