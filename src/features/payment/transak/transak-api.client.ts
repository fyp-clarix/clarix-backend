import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import {
  TRANSAK_ORDER_STATUSES,
  TRANSAK_STAGING,
  transakOrderSchema,
  widgetResponseSchema,
  type TransakClient,
  type TransakOrder,
  type TransakProduct,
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
const ordersResponseSchema = z.object({ data: z.array(transakOrderSchema) });
// Get Orders answers 400 "Invalid partnerOrderId or order not found" until the user submits the order.
const NOT_FOUND = Symbol('not-found');

type AccessToken = { value: string; expiresAt: number };

// Transak's staging partner API. The API secret and the access token are never logged or returned.
export class TransakApiClient implements TransakClient {
  private readonly logger = new Logger(TransakApiClient.name);
  private token: AccessToken | null = null;
  private refreshing: Promise<AccessToken> | null = null;

  constructor(
    private readonly options: TransakApiOptions,
  ) {}

  async createWidgetUrl(request: WidgetUrlRequest): Promise<string> {
    const isBuy = request.product === 'BUY';
    const widgetParams = {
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
      // Amounts go as JSON numbers: the widget ignores a string amount and shows its own default (2026-12-01).
      // They only prefill the widget; what moves is still our stored decimal.
      ...(isBuy
        ? { fiatAmount: Number(request.fiatAmount) }
        : { cryptoAmount: Number(request.cryptoAmount), walletRedirection: true }),
    };
    // What Transak is asked to open, without the API key; the wallet address is public on Sepolia anyway.
    const { apiKey: _apiKey, ...shown } = widgetParams;
    this.logger.log(`Widget requested: ${JSON.stringify(shown)}`);

    const response = await this.call(`${TRANSAK_STAGING.gatewayUrl}/api/v2/auth/session`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'access-token': await this.accessToken(),
        'x-api-key': this.options.apiKey,
        'x-user-ip': request.userIp,
      },
      body: JSON.stringify({ widgetParams }),
    });

    const { data } = widgetResponseSchema.parse(response);
    this.logger.log(`Widget created for ${request.product} order ${request.partnerOrderId}`);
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

  /**
   * Finds Transak's order for one of ours by the partnerOrderId we gave the widget; null while the user hasn't
   * submitted it in the widget. Transak sends webhooks only to URLs its team registers, so this is how our orders
   * get linked (2026-11-30). Get Orders returns only COMPLETED orders unless asked: every status is listed.
   */
  async findOrder(partnerOrderId: string, product: TransakProduct, since: Date): Promise<TransakOrder | null> {
    const query = new URLSearchParams({
      'filter[partnerOrderId]': partnerOrderId,
      'filter[productsAvailed]': JSON.stringify([product]),
      'filter[status]': JSON.stringify(TRANSAK_ORDER_STATUSES),
      // Get Orders looks back 90 days by default; a day before ours covers time zones.
      startDate: new Date(since.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      limit: '5',
    });
    const response = await this.call(`${TRANSAK_STAGING.partnerApiUrl}/partners/api/v2/orders?${query}`, {
      headers: {
        accept: 'application/json',
        'access-token': await this.accessToken(),
        'x-api-key': this.options.apiKey,
      },
    }, NOT_FOUND);

    // Exact match is Transak's filter; checked again so another order can never be taken for ours.
    const found = response === NOT_FOUND ? null : (ordersResponseSchema.parse(response).data.find((order) => order.partnerOrderId === partnerOrderId) ?? null);
    // An order still not submitted (often a closed widget) is checked every sweep, so only a found one is logged.
    if (found) this.logger.log(`Order ${partnerOrderId} (${product}) on Transak: ${found.id}, ${found.isBuyOrSell}, ${found.status}`);
    return found;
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
    this.token = { value: data.accessToken, expiresAt: data.expiresAt * 1000 };
    this.logger.log(`Transak access token refreshed; valid until ${new Date(this.token.expiresAt).toISOString()}`);
    return this.token;
  }

  /**
   * JSON fetch; a network error or non-2xx answer is an outage to the caller. Logs the status only. With notFound,
   * Transak's "not found" answer (a 400 saying so, for an unknown partnerOrderId) returns it instead.
   */
  private async call(url: string, init: RequestInit, notFound?: typeof NOT_FOUND): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      this.logger.warn(`Transak unreachable (${new URL(url).pathname})`);
      throw new ServiceUnavailableException('Transak is unreachable; try again');
    }
    if (notFound && (response.status === 404 || response.status === 400)) {
      // The message arrives nested: { error: { statusCode: 400, message: "Invalid partnerOrderId or order not found" } }.
      const body = (await response.json().catch(() => null)) as { message?: unknown; error?: { message?: unknown } } | null;
      const message = body?.error?.message ?? body?.message;
      if (typeof message === 'string' && /not found/i.test(message)) return notFound;
    }
    if (!response.ok) {
      this.logger.warn(`Transak answered ${response.status} (${new URL(url).pathname})`);
      throw new ServiceUnavailableException('Transak refused the request; try again');
    }
    return response.json();
  }
}

