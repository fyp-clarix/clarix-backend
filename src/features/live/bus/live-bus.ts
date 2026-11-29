import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../../../config/index.js';
import type { LiveMessage } from '../live.types.js';

const CHANNEL = 'clarix:live';

/**
 * Redis pub/sub between backend instances (S8). One connection publishes, one subscribes: a subscribed Redis
 * connection can run no other command. Redis keeps nothing, so a message nobody hears is gone; the database
 * stays the record, and a page catches up on its next load.
 */
@Injectable()
export class LiveBus implements OnModuleDestroy {
  private readonly logger = new Logger(LiveBus.name);
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly handlers: ((messages: LiveMessage[]) => void)[] = [];

  constructor(config: ConfigService<Env, true>) {
    const url = config.getOrThrow('REDIS_URL', { infer: true });
    this.publisher = new Redis(url, { lazyConnect: false });
    this.subscriber = new Redis(url, { lazyConnect: false });
    for (const client of [this.publisher, this.subscriber]) {
      // ioredis reconnects by itself; the error is logged without the URL, which holds the password.
      client.on('error', (error: Error) =>
        this.logger.warn(`Redis: ${error.message}`),
      );
    }
    void this.subscriber.subscribe(CHANNEL);
    this.subscriber.on('message', (_channel: string, raw: string) => {
      let messages: LiveMessage[];
      try {
        messages = JSON.parse(raw) as LiveMessage[];
      } catch {
        return;
      }
      for (const handler of this.handlers) handler(messages);
    });
  }

  async publish(messages: LiveMessage[]): Promise<void> {
    if (messages.length > 0)
      await this.publisher.publish(CHANNEL, JSON.stringify(messages));
  }

  onMessages(handler: (messages: LiveMessage[]) => void): void {
    this.handlers.push(handler);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.subscriber.quit(), this.publisher.quit()]);
  }
}
