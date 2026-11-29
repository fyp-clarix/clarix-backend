import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { SystemHealthService } from './system-health.service.js';
import { LivePublisher } from '../live/bus/live-publisher.js';

// Checks every 15 minutes. A plain interval, so no scheduler dependency; off under e2e tests, which call
// SystemHealthService.check themselves.
const TICK_MS = 15 * 60_000;

@Injectable()
export class SystemHealthWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SystemHealthWorker.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly systemHealthService: SystemHealthService,
    private readonly config: ConfigService<Env, true>,
    private readonly live: LivePublisher,
  ) {}

  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      await this.live.scope(() => this.systemHealthService.check());
    } catch (error) {
      this.logger.warn(`System health check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
