import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { DonationService } from './donation.service.js';
import { LivePublisher } from '../live/bus/live-publisher.js';

// Settles donations whose receipt arrived after the donate request stopped waiting. A plain interval, so no
// scheduler dependency; off under e2e tests, which call DonationService.sweep themselves.
@Injectable()
export class DonationSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DonationSweeper.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly donationService: DonationService,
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

  // Skips a tick while the previous sweep is still waiting on the chain.
  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.live.scope(() => this.donationService.sweep());
    } catch (error) {
      this.logger.warn(`Donation sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
