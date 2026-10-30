import { Module } from '@nestjs/common';
import { AccountModule } from '../account/account.module.js';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { SessionModule } from '../auth/session/session.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

@Module({
  imports: [AccountModule, SessionModule, ActivityLogModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
