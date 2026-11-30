import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { SessionModule } from '../../auth/session/session.module.js';
import { EventModule } from '../../event/event.module.js';
import { MissionModule } from '../../mission/mission.module.js';
import { NotificationModule } from '../../notification/notification.module.js';
import { MembershipModule } from '../../organization/membership/membership.module.js';
import { OrganizationModule } from '../../organization/organization.module.js';
import { ProviderOrderModule } from '../../payment/provider-order/provider-order.module.js';
import { RequestModule } from '../../request/request.module.js';
import { WalletModule } from '../../wallet/wallet.module.js';
import { LiveBusModule } from '../bus/live-bus.module.js';
import { LiveController } from './controllers/live.controller.js';
import { PublicLiveController } from './controllers/public-live.controller.js';
import { LiveHub } from './live-hub.js';
import { LiveResolvers } from './live-resolvers.js';
import { LiveTopics } from './live-topics.js';

// The streaming side of live updates (S8): the SSE routes and this instance's hub. It reads through the features'
// own services, so it depends on them; features never depend on it.
@Module({
  imports: [LiveBusModule, NotificationModule, SessionModule, MembershipModule, WalletModule, RequestModule, EventModule, MissionModule, AuditModule, OrganizationModule, ProviderOrderModule],
  controllers: [LiveController, PublicLiveController],
  providers: [LiveHub, LiveResolvers, LiveTopics],
  exports: [LiveHub],
})
export class LiveStreamModule {}
