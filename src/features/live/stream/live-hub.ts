import {
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Observable, type Subscriber } from 'rxjs';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { SessionService } from '../../auth/session/session.service.js';
import { NotificationService } from '../../notification/notification.service.js';
import { LiveBus } from '../bus/live-bus.js';
import type { LiveMessage } from '../live.types.js';
import { LiveResolvers } from './live-resolvers.js';
import { LiveTopics } from './live-topics.js';

// Often enough that proxies keep the connection open; each beat also re-checks the session.
const HEARTBEAT_MS = 25_000;

type Connection = {
  viewer: AuthenticatedSession | null;
  topics: Set<string>;
  organizationId: string | null;
  subscriber: Subscriber<MessageEvent>;
};

/**
 * This instance's open streams (S8). Every instance hears every message from Redis and serves only its own
 * connections: for each message it finds the connections following one of its topics and builds the payload
 * once per viewer. Event ids are send times, so a reconnecting browser's Last-Event-ID replays the
 * notifications it missed; anything else catches up on the next page load.
 */
@Injectable()
export class LiveHub implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveHub.name);
  private readonly connections = new Set<Connection>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly bus: LiveBus,
    private readonly topics: LiveTopics,
    private readonly resolvers: LiveResolvers,
    private readonly notifications: NotificationService,
    private readonly sessions: SessionService,
    private readonly cls: ClsService,
  ) {}

  onModuleInit(): void {
    this.bus.onMessages((messages) => void this.deliver(messages));
    this.timer = setInterval(() => void this.beat(), HEARTBEAT_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const connection of this.connections) connection.subscriber.complete();
  }

  /** Opens a stream; it starts with "ready" once its topics are known (and any missed notifications are sent). */
  connect(
    viewer: AuthenticatedSession | null,
    lastEventId?: string,
  ): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      const connection: Connection = {
        viewer,
        topics: new Set(),
        organizationId: null,
        subscriber,
      };
      void this.open(connection, lastEventId).catch((error: unknown) => {
        this.logger.warn(
          `Live stream not opened: ${error instanceof Error ? error.message : String(error)}`,
        );
        subscriber.complete();
      });
      return () => this.connections.delete(connection);
    });
  }

  /** Open streams on this instance, for tests. */
  get size(): number {
    return this.connections.size;
  }

  private async open(
    connection: Connection,
    lastEventId?: string,
  ): Promise<void> {
    await this.cls.run(async () => {
      Object.assign(connection, await this.topics.for(connection.viewer));
      this.connections.add(connection);
      const since = Number(lastEventId);
      if (connection.viewer && lastEventId && Number.isFinite(since)) {
        for (const notification of await this.notifications.since(
          connection.viewer.accountId,
          new Date(since),
        )) {
          this.send(connection, 'notification', notification.id, {
            notification,
            unreadCount: null,
          });
        }
      }
    });
    this.send(connection, 'ready', null, { topics: connection.topics.size });
  }

  private send(
    connection: Connection,
    type: string,
    id: string | null,
    data: unknown,
  ): void {
    connection.subscriber.next({
      type,
      id: String(Date.now()),
      data: { id, data },
    });
  }

  private async deliver(messages: LiveMessage[]): Promise<void> {
    for (const message of messages) {
      try {
        if ('control' in message) await this.control(message);
        else await this.push(message);
      } catch (error) {
        this.logger.warn(
          `Live message not delivered: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async push(
    message: Extract<LiveMessage, { resource: string }>,
  ): Promise<void> {
    const targets = [...this.connections].filter((c) =>
      message.topics.some((t) => c.topics.has(t)),
    );
    if (targets.length === 0) return;

    // One build per viewer, however many tabs it has open.
    const built = new Map<string, Promise<unknown>>();
    await this.cls.run(async () => {
      for (const connection of targets) {
        const key = connection.viewer?.accountId ?? 'public';
        if (!built.has(key))
          built.set(
            key,
            this.resolvers.resolve(
              message.resource,
              message.id,
              connection.viewer,
            ),
          );
        const payload = await built.get(key);
        if (payload !== null && payload !== undefined)
          this.send(connection, message.resource, message.id, payload);
      }
    });
  }

  private async control(
    message: Extract<LiveMessage, { control: string }>,
  ): Promise<void> {
    for (const connection of this.connections) {
      const accountId = connection.viewer?.accountId;
      const affected =
        'accountId' in message
          ? accountId === message.accountId
          : connection.organizationId === message.organizationId;
      if (!affected) continue;
      if (message.control === 'close-account') {
        connection.subscriber.complete();
        continue;
      }
      await this.cls.run(async () =>
        Object.assign(connection, await this.topics.for(connection.viewer)),
      );
    }
  }

  // Keeps proxies from closing idle streams, and ends those whose session is over (sign-out, expiry, suspension).
  private async beat(): Promise<void> {
    const checked = new Map<string, Promise<boolean>>();
    await this.cls.run(async () => {
      for (const connection of this.connections) {
        const sessionId = connection.viewer?.sessionId;
        if (sessionId) {
          if (!checked.has(sessionId))
            checked.set(sessionId, this.sessions.isActive(sessionId));
          if (!(await checked.get(sessionId))) {
            connection.subscriber.complete();
            continue;
          }
        }
        this.send(connection, 'ping', null, null);
      }
    });
  }
}
