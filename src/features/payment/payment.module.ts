import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { OrganizationWalletRampController } from './provider-order/organization-wallet-ramp.controller.js';
import { ProviderOrderController } from './provider-order/provider-order.controller.js';
import { ProviderOrderRepository } from './provider-order/provider-order.repository.js';
import { ProviderOrderService } from './provider-order/provider-order.service.js';
import { ProviderOrderSweeper } from './provider-order/provider-order.sweeper.js';
import { TransakWebhookController } from './provider-order/transak-webhook.controller.js';
import { WalletRampController } from './provider-order/wallet-ramp.controller.js';
import { TransakApiClient } from './transak/transak-api.client.js';
import { TRANSAK_CLIENT, type TransakClient } from './transak/transak.types.js';

// On-ramp and off-ramp through Transak staging. MembershipModule for @OrgRoles on the organization route.
@Module({
  imports: [ActivityLogModule, WalletModule, MembershipModule],
  controllers: [WalletRampController, OrganizationWalletRampController, ProviderOrderController, TransakWebhookController],
  providers: [
    {
      provide: TRANSAK_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): TransakClient => {
        switch (config.get('TRANSAK_DRIVER', { infer: true })) {
          case 'transak':
            return new TransakApiClient({
              apiKey: config.getOrThrow('TRANSAK_API_KEY', { infer: true }),
              apiSecret: config.getOrThrow('TRANSAK_API_SECRET', { infer: true }),
              // The widget is opened from the frontend; its first allowed origin names the domain.
              referrerDomain: new URL(config.get('FRONTEND_ORIGINS', { infer: true })[0]).hostname,
              environment: config.get('TRANSAK_ENV', { infer: true }),
            });
          case 'test':
            throw new Error('TRANSAK_DRIVER=test: the e2e suite must override TRANSAK_CLIENT with its fake');
        }
      },
    },
    ProviderOrderRepository,
    ProviderOrderService,
    ProviderOrderSweeper,
  ],
  exports: [TRANSAK_CLIENT],
})
export class PaymentModule {}
