import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../../config/env.schema.js';

/** How long an offered nudge can still be answered. */
export const NUDGE_TTL_SECONDS = 120;
/** Signals one account may send in a minute. */
export const SIGNAL_LIMIT_PER_MINUTE = 20;

const nudgeKey = (accountId: string, id: string) =>
  `clarix:nudge:${accountId}:${id}`;
const rateKey = (accountId: string) => `clarix:nudge-rate:${accountId}`;

/**
 * Where offered nudges wait for the user's answer (2026-12-16): Redis only, under the account's own key, gone
 * after two minutes or once answered. Never PostgreSQL. Also counts each account's signals. Its own connection,
 * opened on first use; when Redis is missing or down the nudge routes answer 503 and the browser stays quiet.
 */
@Injectable()
export class NudgeStore implements OnModuleDestroy {
  private readonly logger = new Logger(NudgeStore.name);
  private readonly redis: Redis | null;

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('REDIS_URL', { infer: true });
    this.redis = url
      ? new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          commandTimeout: 2000,
        })
      : null;
    // ioredis reconnects by itself; the error is logged without the URL, which holds the password.
    this.redis?.on('error', (error: Error) =>
      this.logger.warn(`Redis: ${error.message}`),
    );
  }

  /** Counts one signal; false once the account is over its limit for this minute. */
  async allow(accountId: string): Promise<boolean> {
    const key = rateKey(accountId);
    const results = await this.run((redis) =>
      redis.multi().set(key, 0, 'EX', 60, 'NX').incr(key).exec(),
    );
    const count = Number(results?.[1]?.[1]);
    if (!Number.isFinite(count)) throw unavailable();
    return count <= SIGNAL_LIMIT_PER_MINUTE;
  }

  async put(accountId: string, id: string, value: unknown): Promise<void> {
    await this.run((redis) =>
      redis.set(
        nudgeKey(accountId, id),
        JSON.stringify(value),
        'EX',
        NUDGE_TTL_SECONDS,
      ),
    );
  }

  /** Reads and removes in one step, so a nudge is answered at most once; null when gone or never this account's. */
  async take(accountId: string, id: string): Promise<unknown> {
    const key = nudgeKey(accountId, id);
    const results = await this.run((redis) =>
      redis.multi().get(key).del(key).exec(),
    );
    const raw = results?.[0]?.[1];
    return typeof raw === 'string' ? (JSON.parse(raw) as unknown) : null;
  }

  private async run<T>(command: (redis: Redis) => Promise<T>): Promise<T> {
    if (!this.redis) throw unavailable();
    try {
      return await command(this.redis);
    } catch (error) {
      this.logger.warn(
        `Nudge store: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw unavailable();
    }
  }

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}

const unavailable = () =>
  new ServiceUnavailableException('Suggestions are not available right now');
