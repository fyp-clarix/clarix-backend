import { Injectable, Logger } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { LiveEntry } from '../live.types.js';
import { LiveBus } from './live-bus.js';
import { LiveRouter } from './live-router.js';

const QUEUE = Symbol('live-queue');
type Queue = { entries: LiveEntry[]; open: boolean };

/**
 * Publishes live updates only after their action committed. DomainEventService queues entries while the action
 * runs; a scope (a request, through LiveInterceptor, or a worker run) publishes them once it finishes without an
 * error, after its transactions have committed. A failed scope publishes nothing: its committed steps show on the
 * next page load. Outside any scope (e2e tests calling services directly) an entry is published straight away.
 */
@Injectable()
export class LivePublisher {
  private readonly logger = new Logger(LivePublisher.name);

  constructor(
    private readonly cls: ClsService,
    private readonly bus: LiveBus,
    private readonly router: LiveRouter,
  ) {}

  queue(entry: LiveEntry): void {
    const queue = this.cls.isActive() ? this.cls.get<Queue | undefined>(QUEUE) : undefined;
    if (queue?.open) queue.entries.push(entry);
    else void this.publish([entry]);
  }

  /** Opens a queue in the current request context; LiveInterceptor publishes or drops it. */
  open(): Queue {
    const queue: Queue = { entries: [], open: true };
    this.cls.set(QUEUE, queue);
    return queue;
  }

  close(queue: Queue, succeeded: boolean): void {
    queue.open = false;
    if (succeeded) void this.publish(queue.entries);
  }

  /** Runs a worker step in its own context, publishing what it queued once it succeeds. */
  scope<T>(work: () => Promise<T>): Promise<T> {
    return this.cls.run(async () => {
      const queue = this.open();
      try {
        const result = await work();
        this.close(queue, true);
        return result;
      } catch (error) {
        this.close(queue, false);
        throw error;
      }
    });
  }

  // Never throws: a live update lost to a Redis outage must not fail anything.
  private async publish(entries: LiveEntry[]): Promise<void> {
    if (entries.length === 0) return;
    try {
      await this.bus.publish(await this.router.route(entries));
    } catch (error) {
      this.logger.warn(`Live update not published: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
