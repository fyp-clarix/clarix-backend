import { Module } from '@nestjs/common';
import { ProviderOrderModule } from './provider-order/provider-order.module.js';
import { TransakModule } from './transak/transak.module.js';

// Fiat on-ramp and off-ramp through Transak staging (S6).
@Module({
  imports: [TransakModule, ProviderOrderModule],
  exports: [TransakModule, ProviderOrderModule],
})
export class PaymentModule {}
