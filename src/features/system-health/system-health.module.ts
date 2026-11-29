import { Module } from '@nestjs/common';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { SystemHealthRepository } from './system-health.repository.js';
import { SystemHealthService } from './system-health.service.js';
import { SystemHealthWorker } from './system-health.worker.js';

// Alerts the system admins when anchoring, the platform's wallets or Transak stop working (S8).
@Module({
  imports: [DomainEventModule],
  providers: [SystemHealthRepository, SystemHealthService, SystemHealthWorker],
})
export class SystemHealthModule {}
