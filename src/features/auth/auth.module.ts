import { Module } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { AuthController } from './controllers/auth.controller.js';
import { PasswordService } from './services/password.service.js';
import { AccountModule } from '../account/account.module.js';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { SessionModule } from './session/session.module.js';
import { APP_GUARD } from '@nestjs/core';
import { SessionGuard } from './guards/session.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { MembershipModule } from '../organization/membership/membership.module.js';

@Module({
  imports: [AccountModule, ActivityLogModule, WalletModule, SessionModule, MembershipModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    // Global guards run in registration order: authenticate first, then check roles.
    {
      provide: APP_GUARD,
      useClass: SessionGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
