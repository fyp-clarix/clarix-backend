import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/index.js';
import { ProviderOrderService } from './provider-order.service.js';
import { LivePublisher } from '../../live/bus/live-publisher.js';

// Asks Transak about pending orders: the only way they move, since Transak sends no webhook here. A plain
// interval, so no scheduler dependency; off under e2e tests, which call ProviderOrderService.sweep themselves.
@Injectable()
export class ProviderOrderSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProviderOrderSweeper.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly providerOrderService: ProviderOrderService,
    private readonly config: ConfigService<Env, true>,
    private readonly live: LivePublisher,
  ) {}

  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setInterval(() => void this.tick(), this.config.get('PENDING_SWEEP_INTERVAL_MS', { infer: true }));
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // Skips a tick while the previous sweep is still waiting on Transak or the chain.
  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.live.scope(() => this.providerOrderService.sweep());
    } catch (error) {
      this.logger.warn(`Provider order sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
