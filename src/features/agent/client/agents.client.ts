import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.schema.js';

/**
 * Calls the agents service as the backend itself ("Authorization: Service <AGENT_SERVICE_TOKEN>", 2026-12-16).
 * Not configured, unreachable, too slow or an error answer are all the same to the caller: 503, and the user's
 * page carries on without the agents.
 */
@Injectable()
export class AgentsClient {
  private readonly logger = new Logger(AgentsClient.name);
  private readonly url: string | undefined;
  private readonly token: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.url = config.get('AGENTS_URL', { infer: true });
    this.token = config.get('AGENT_SERVICE_TOKEN', { infer: true });
  }

  get configured(): boolean {
    return !!this.url && !!this.token;
  }

  /** POSTs JSON; the timeout covers reading the answer too. Returns only a 2xx answer. */
  async post(
    path: string,
    body: unknown,
    timeoutMs: number,
    accept = 'application/json',
  ): Promise<Response> {
    if (!this.url || !this.token) throw unavailable();
    let response: Response;
    try {
      response = await fetch(`${this.url.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept,
          authorization: `Service ${this.token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      this.logger.warn(`The agents service is unreachable (${path})`);
      throw unavailable();
    }
    if (!response.ok) {
      this.logger.warn(
        `The agents service answered ${response.status} (${path})`,
      );
      throw unavailable();
    }
    return response;
  }

  /** POSTs JSON and reads a JSON answer. */
  async json(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    const response = await this.post(path, body, timeoutMs);
    try {
      return (await response.json()) as unknown;
    } catch {
      this.logger.warn(`The agents service sent no usable answer (${path})`);
      throw unavailable();
    }
  }
}

const unavailable = () =>
  new ServiceUnavailableException('The copilot is not available right now');
