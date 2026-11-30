import type { TransakClient, TransakOrder, TransakProduct, WidgetUrlRequest } from '../../src/features/payment/transak/transak.types.js';
import { transakOrderSchema } from '../../src/features/payment/transak/transak.types.js';

// Transak for the e2e suite, which replaces TRANSAK_CLIENT with it (helpers.ts). Tests decide what Transak's
// order looks like; the background check then finds it by partnerOrderId, as it does on staging.
export class FakeTransakClient implements TransakClient {
  readonly widgetRequests: WidgetUrlRequest[] = [];
  /** Every Transak order id asked about with getOrder. */
  readonly lookups: string[] = [];
  /** Every partnerOrderId searched for with findOrder. */
  readonly searches: string[] = [];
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

  async findOrder(partnerOrderId: string, product: TransakProduct): Promise<TransakOrder | null> {
    this.searches.push(partnerOrderId);
    return [...this.orders.values()].find((o) => o.partnerOrderId === partnerOrderId && o.isBuyOrSell === product) ?? null;
  }

  /** Sets Transak's side of an order, as if the user had progressed in the widget. */
  setOrder(order: Partial<TransakOrder> & Pick<TransakOrder, 'id' | 'isBuyOrSell' | 'status'>): TransakOrder {
    const full = transakOrderSchema.parse({ ...this.orders.get(order.id), ...order });
    this.orders.set(order.id, full);
    return full;
  }

  reset(): void {
    this.widgetRequests.length = 0;
    this.lookups.length = 0;
    this.searches.length = 0;
    this.orders.clear();
  }
}
