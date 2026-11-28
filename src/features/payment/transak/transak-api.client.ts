import { Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  TRANSAK_STAGING,
  transakOrderSchema,
  widgetResponseSchema,
  type TransakClient,
  type TransakOrder,
  type TransakWebhookEvent,
  type WidgetUrlRequest,
} from './transak.types.js';

// Refresh this long before the token's 7-day expiry, so a call never goes out with a token about to lapse.
const REFRESH_MARGIN_MS = 60 * 60 * 1000;

export type TransakApiOptions = {
  apiKey: string;
  apiSecret: string;
  /** Mandatory widget parameter: the frontend's domain. */
  referrerDomain: string;
  environment: string;
};

const refreshResponseSchema = z.object({
  data: z.object({ accessToken: z.string().min(1), expiresAt: z.number() }),
});
const orderResponseSchema = z.object({ data: transakOrderSchema });
const webhookPayloadSchema = z.object({ eventID: z.string().min(1), webhookData: transakOrderSchema });

type AccessToken = { value: string; expiresAt: number };

// Transak's staging partner API. The API secret and the access token are never logged or returned.
export class TransakApiClient implements TransakClient {
  private readonly logger = new Logger(TransakApiClient.name);
  private token: AccessToken | null = null;
  // Webhooks are signed with the token current when Transak sent them; one in flight across a refresh
  // still verifies against the previous token.
  private previousToken: AccessToken | null = null;
  private refreshing: Promise<AccessToken> | null = null;

  constructor(
    private readonly options: TransakApiOptions,
  ) {}

  async createWidgetUrl(request: WidgetUrlRequest): Promise<string> {
    const isBuy = request.product === 'BUY';

    const response = await this.call(`${TRANSAK_STAGING.gatewayUrl}/api/v2/auth/session`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'access-token': await this.accessToken(),
        'x-api-key': this.options.apiKey,
        'x-user-ip': request.userIp,
      },
      body: JSON.stringify({
        widgetParams: {
          apiKey: this.options.apiKey,
          referrerDomain: this.options.referrerDomain,
          environment: this.options.environment,
          productsAvailed: request.product,
          partnerOrderId: request.partnerOrderId,
          walletAddress: request.walletAddress,
          disableWalletAddressForm: true,
          fiatCurrency: request.fiatCurrency,
          cryptoCurrencyCode: 'USDC',
          network: 'ethereum',
          ...(isBuy ? {
            fiatAmount: request.fiatAmount,
          } : {
            cryptoAmount: request.cryptoAmount,
            walletRedirection: true,
          }),
        }
      }),
    });

    const { data } = widgetResponseSchema.parse(response);

    return data.widgetUrl;
  }

  async getOrder(transakOrderId: string): Promise<TransakOrder> {
    const response = await this.call(`${TRANSAK_STAGING.partnerApiUrl}/partners/api/v2/order/${encodeURIComponent(transakOrderId)}`, {
      headers: {
        accept: 'application/json',
        'access-token': await this.accessToken(),
        'x-api-key': this.options.apiKey,
      },
    });

    const { data } = orderResponseSchema.parse(response);

    return data;
  }

  // The body's `data` is a JWT signed HS256 with the access token current when Transak sent it.
  async verifyWebhook(token: string): Promise<TransakWebhookEvent> {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) throw new UnauthorizedException('Malformed webhook');

    // Only HS256: a token naming another algorithm (or "none") is refused before any signature check.
    const jwtHeader = z.object({ alg: z.literal('HS256') }).safeParse(decodeSegment(header));
    if (!jwtHeader.success) throw new UnauthorizedException('Unexpected webhook algorithm');

    // After a restart no token is cached yet; fetching one gives the token Transak now signs with.
    await this.accessToken();
    const candidates = [this.token, this.previousToken].filter((t): t is AccessToken => t !== null);
    const given = Buffer.from(signature, 'base64url');
    const verified = candidates.some(({ value }) => {
      const expected = createHmac('sha256', value).update(`${header}.${payload}`).digest();
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    if (!verified) throw new UnauthorizedException('Webhook signature does not verify');

    const parsed = webhookPayloadSchema.safeParse(decodeSegment(payload));
    if (!parsed.success) throw new UnauthorizedException('Unexpected webhook payload');

    return { eventId: parsed.data.eventID, order: parsed.data.webhookData };
  }

  /** The partner access token, refreshed when near expiry. Concurrent callers share one refresh. */
  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - REFRESH_MARGIN_MS > Date.now()) return this.token.value;
    this.refreshing ??= this.refreshToken().finally(() => {
      this.refreshing = null;
    });
    return (await this.refreshing).value;
  }

  // Exchanges the API secret for a 7-day access token.
  private async refreshToken(): Promise<AccessToken> {
    const response = await this.call(`${TRANSAK_STAGING.partnerApiUrl}/partners/api/v2/refresh-token`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-api-key': this.options.apiKey,
        'api-secret': this.options.apiSecret,
      },
      body: JSON.stringify({ apiKey: this.options.apiKey }),
    });
    const { data } = refreshResponseSchema.parse(response);
    this.previousToken = this.token;
    this.token = { value: data.accessToken, expiresAt: data.expiresAt * 1000 };
    this.logger.log(`Transak access token refreshed; valid until ${new Date(this.token.expiresAt).toISOString()}`);
    return this.token;
  }

  /** JSON fetch; a network error or non-2xx answer is an outage to the caller. Logs the status only. */
  private async call(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      this.logger.warn(`Transak unreachable (${new URL(url).pathname})`);
      throw new ServiceUnavailableException('Transak is unreachable; try again');
    }
    if (!response.ok) {
      this.logger.warn(`Transak answered ${response.status} (${new URL(url).pathname})`);
      throw new ServiceUnavailableException('Transak refused the request; try again');
    }
    return response.json();
  }
}

// One base64url JWT segment, as JSON; anything undecodable is a refused webhook.
function decodeSegment(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw new UnauthorizedException('Malformed webhook');
  }
}
