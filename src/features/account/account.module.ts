import { Module } from '@nestjs/common';
import { AccountService } from './account.service.js';
import { AccountRepository } from './account.repository.js';
import { AdminAccountController } from './controllers/admin-account.controller.js';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { SessionModule } from '../auth/session/session.module.js';

@Module({
  imports: [SessionModule, DomainEventModule],
  controllers: [AdminAccountController],
  providers: [AccountService, AccountRepository],
  exports: [AccountService],
})
export class AccountModule {}
