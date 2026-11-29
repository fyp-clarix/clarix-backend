import { UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  TransakClient,
  TransakOrder,
  TransakWebhookEvent,
  WidgetUrlRequest,
} from '../../src/features/payment/transak/transak.types.js';
import { transakOrderSchema } from '../../src/features/payment/transak/transak.types.js';

const SECRET = 'e2e-transak-access-token';

// Transak for the e2e suite, which replaces TRANSAK_CLIENT with it (helpers.ts). Tests decide what
// Transak's order looks like and sign webhooks as Transak would (HS256 with the access token).
export class FakeTransakClient implements TransakClient {
  readonly widgetRequests: WidgetUrlRequest[] = [];
  /** Every Transak order id asked about with getOrder. */
  readonly lookups: string[] = [];
  private readonly orders = new Map<string, TransakOrder>();

  async createWidgetUrl(request: WidgetUrlRequest): Promise<string> {
    this.widgetRequests.push(request);
    return `https://global-stg.transak.com/?sessionId=fake-${request.partnerOrderId}`;
  }

  async getOrder(transakOrderId: string): Promise<TransakOrder> {
    this.lookups.push(transakOrderId);
    const order = this.orders.get(transakOrderId);
    if (!order) throw new Error(`Fake Transak has no order ${transakOrderId}`);
    return order;
  }

  async verifyWebhook(token: string): Promise<TransakWebhookEvent> {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) throw new UnauthorizedException('Malformed webhook');
    const expected = createHmac('sha256', SECRET).update(`${header}.${payload}`).digest();
    const given = Buffer.from(signature, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException('Webhook signature does not verify');
    }
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { eventID: string; webhookData: unknown };
    return { eventId: body.eventID, order: transakOrderSchema.parse(body.webhookData) };
  }

  /** Sets Transak's side of an order, as if the user had progressed in the widget. */
  setOrder(order: Partial<TransakOrder> & Pick<TransakOrder, 'id' | 'isBuyOrSell' | 'status'>): TransakOrder {
    const full = transakOrderSchema.parse({ ...this.orders.get(order.id), ...order });
    this.orders.set(order.id, full);
    return full;
  }

  /** A webhook body as Transak sends it, signed with `secret` (a wrong one tests the refusal). */
  webhook(eventId: string, order: TransakOrder, secret = SECRET): { data: string } {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ eventID: eventId, webhookData: order })}`;
    const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
    return { data: `${unsigned}.${signature}` };
  }

  reset(): void {
    this.widgetRequests.length = 0;
    this.lookups.length = 0;
    this.orders.clear();
  }
}
