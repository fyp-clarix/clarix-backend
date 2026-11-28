import { Module } from '@nestjs/common';
import { AccountService } from './account.service.js';
import { AccountRepository } from './account.repository.js';
import { AdminAccountController } from './controllers/admin-account.controller.js';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { SessionModule } from '../auth/session/session.module.js';

@Module({
  imports: [SessionModule, ActivityLogModule],
  controllers: [AdminAccountController],
  providers: [AccountService, AccountRepository],
  exports: [AccountService],
})
export class AccountModule {}
