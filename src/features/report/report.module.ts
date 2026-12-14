import { Module } from '@nestjs/common';
import { MembershipModule } from '../organization/membership/membership.module.js';
import {
  AdminEventReportController,
  EventReportController,
} from './controllers/event-report.controller.js';
import { OrganizationReportController } from './controllers/organization-report.controller.js';
import { PublicReportController } from './controllers/public-report.controller.js';
import { WalletStatementController } from './controllers/wallet-statement.controller.js';
import {
  LeaderboardController,
  PublicLeaderboardController,
} from './controllers/leaderboard.controller.js';
import { LeaderboardRepository } from './leaderboard.repository.js';
import { LeaderboardService } from './leaderboard.service.js';
import { ReportRepository } from './report.repository.js';
import { ReportService } from './report.service.js';

// S8 reports (R1–R4 signed in, T1–T3 public) and the contribution leaderboard. Read-only; MembershipModule for @OrgRoles.
@Module({
  imports: [MembershipModule],
  controllers: [
    EventReportController,
    AdminEventReportController,
    OrganizationReportController,
    WalletStatementController,
    PublicReportController,
    PublicLeaderboardController,
    LeaderboardController,
  ],
  providers: [
    ReportService,
    ReportRepository,
    LeaderboardService,
    LeaderboardRepository,
  ],
  exports: [ReportService],
})
export class ReportModule {}
