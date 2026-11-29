import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/index.js';
import { AnchorService } from './anchor.service.js';

// Checks twice a minute; AnchorService decides whether a batch is due. A plain interval, so no scheduler
// dependency; off under e2e tests, which call AnchorService.tick themselves.
const TICK_MS = 30_000;

@Injectable()
export class AnchorWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AnchorWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly anchorService: AnchorService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // Skips a tick while the previous one is still waiting on the chain.
  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.anchorService.tick();
    } catch (error) {
      this.logger.warn(`Anchor tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
