import { Transactional } from '@nestjs-cls/transactional';
import { ConflictException, Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAddress } from 'ethers';
import { z } from 'zod';
import type { Env } from '../../../config/env.schema.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { ProviderMode, ProviderOrderPurpose, ProviderOrderStatus } from '../../../generated/prisma/enums.js';
import { DomainEventService } from '../../domain-event/domain-event.service.js';
import { LivePublisher } from '../../live/bus/live-publisher.js';
import { NoticeContext } from '../../notification/notice-context.js';
import type { NotifySpecInput } from '../../notification/notification.service.js';
import { recipients } from '../../notification/recipients.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { ChainService } from '../../chain/chain.service.js';
import { toProviderOrder } from '../../wallet/wallet.mappers.js';
import { WalletService } from '../../wallet/wallet.service.js';
import { TRANSAK_CLIENT, type TransakClient, type TransakOrder, type WidgetUrlRequest } from '../transak/transak.types.js';
import type { RampSessionResponseDto } from './dto/ramp-session-response.dto.js';
import type { StartOffRampDto, StartOnRampDto } from './dto/start-ramp.dto.js';
import type { TransakWebhookDto } from './dto/transak-webhook.dto.js';
import { toProviderOrderStatus } from './provider-order.mappers.js';
import { type OrderWallet, type ProviderOrderDetail, type ProviderReport, ProviderOrderRepository, TRANSAK_PROVIDER } from './provider-order.repository.js';

// Transak's widget link is single-use and expires 5 minutes after it is created.
const WIDGET_URL_TTL_MS = 5 * 60 * 1000;
// An on-ramp never linked to a Transak order by then was abandoned in the widget.
const UNLINKED_ON_RAMP_TTL_MS = 60 * 60 * 1000;

type NewOrder = { purpose: ProviderOrderPurpose; fiatAmount?: string; tokenAmount?: string };
type SettledStatus = Exclude<ProviderOrderStatus, 'PENDING'>;
export type OffRampWalletOwner = { accountId: string } | { organizationId: string };

@Injectable()
export class ProviderOrderService implements OnModuleDestroy {
  private readonly logger = new Logger(ProviderOrderService.name);
  // Deposits started after a webhook was answered; awaited on shutdown so none is cut off mid-send.
  private readonly deposits = new Set<Promise<void>>();

  constructor(
    private readonly repository: ProviderOrderRepository,
    private readonly config: ConfigService<Env, true>,
    private readonly domainEvents: DomainEventService,
    private readonly chainService: ChainService,
    private readonly walletService: WalletService,
    private readonly notices: NoticeContext,
    private readonly live: LivePublisher,
    @Inject(TRANSAK_CLIENT) private readonly transak: TransakClient,
  ) {}

  /** Buy TRNSK into the caller's own personal wallet; @Roles('MEMBER') on the route keeps the admin out. */
  async startOnRamp(auth: AuthenticatedSession, dto: StartOnRampDto, userIp: string): Promise<RampSessionResponseDto> {
    const wallet = await this.repository.findPersonalWallet(auth.accountId);
    if (!wallet) throw new ConflictException('Your account has no wallet');

    const order = await this.createOrder(auth.accountId, wallet, { purpose: ProviderOrderPurpose.ON_RAMP, fiatAmount: dto.fiatAmount });
    return this.openWidget(auth.accountId, order, { product: 'BUY', walletAddress: wallet.address, fiatAmount: dto.fiatAmount, userIp });
  }

  /**
   * Sell TRNSK from the caller's personal wallet or an organization's wallet; the route has checked the
   * caller may (@Roles('MEMBER'), or @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')). Confirming the withdrawal is
   * the caller's authorisation of the transfer (2026-11-30): the TRNSK is sent by sendDeposit, without another
   * request, once Transak gives its deposit address and asks for exactly this amount.
   */
  async startOffRamp(auth: AuthenticatedSession, owner: OffRampWalletOwner, dto: StartOffRampDto, userIp: string): Promise<RampSessionResponseDto> {
    const wallet = 'organizationId' in owner
      ? await this.repository.findOrganizationWallet(owner.organizationId)
      : await this.repository.findPersonalWallet(owner.accountId);
    if (!wallet) throw new ConflictException('organizationId' in owner ? 'This organization has no wallet' : 'Your account has no wallet');

    const { trnsk } = await this.chainService.balances(wallet.address);
    if (this.chainService.toUnits(trnsk) < this.chainService.toUnits(dto.tokenAmount)) {
      throw new ConflictException('Not enough TRNSK in this wallet');
    }

    const order = await this.createOrder(auth.accountId, wallet, { purpose: ProviderOrderPurpose.OFF_RAMP, tokenAmount: dto.tokenAmount }, 'organizationId' in owner ? owner.organizationId : undefined);
    return this.openWidget(auth.accountId, order, { product: 'SELL', walletAddress: wallet.address, cryptoAmount: dto.tokenAmount, userIp });
  }

  /**
   * A Transak webhook. Its body only says which order to look at: the order is re-read with getOrder before
   * anything changes. An order we don't know is ignored (Transak is still answered 200). A deposit it makes
   * ready is sent after Transak is answered, since signing can wait a block or more for a gas top-up.
   */
  async handleWebhook(dto: TransakWebhookDto): Promise<void> {
    const { order: reported } = await this.transak.verifyWebhook(dto.data);
    const ourId = z.uuid().safeParse(reported.partnerOrderId);
    if (!ourId.success) return;
    const remote = await this.refresh(ourId.data, reported.id);
    if (remote) this.depositInBackground(ourId.data, remote);
  }

  /**
   * Brings one order up to date with Transak's view of it. Used by the webhook and the sweep. Returns
   * Transak's order when it is this order's, for the deposit to check against.
   */
  async refresh(orderId: string, transakOrderId: string): Promise<TransakOrder | null> {
    const remote = await this.transak.getOrder(transakOrderId);
    const order = await this.repository.findById(orderId);
    // Transak's order must be the one we handed this id to, for the same direction.
    if (!order || remote.partnerOrderId !== order.id) return null;
    if (remote.isBuyOrSell !== (order.purpose === ProviderOrderPurpose.ON_RAMP ? 'BUY' : 'SELL')) return null;

    let status = toProviderOrderStatus(remote.status);
    let received: string | undefined;
    // A completed on-ramp counts only once its TRNSK is seen on-chain in this order's wallet.
    if (status === ProviderOrderStatus.CONFIRMED && order.purpose === ProviderOrderPurpose.ON_RAMP) {
      received = remote.transactionHash ? await this.chainService.tokenReceived(remote.transactionHash, order.wallet.address) : '0';
      if (received === '0') status = ProviderOrderStatus.PENDING;
    }

    // Kept only with a verified delivery, so the hash always names the transfer that confirmed the order.
    const delivery = received !== undefined && status === ProviderOrderStatus.CONFIRMED ? { tokenAmount: received, txHash: remote.transactionHash! } : undefined;
    await this.applyReport(order, remote, status, delivery);
    return remote;
  }

  /**
   * Sends an off-ramp's TRNSK to Transak's deposit address, exactly once: the claim is committed before
   * signing, so a webhook and the sweep arriving together, or a crash after broadcasting, never send it twice.
   * Only the amount the user confirmed goes, and only to the address taken from Transak's own order.
   */
  private async sendDeposit(orderId: string, remote: TransakOrder): Promise<void> {
    const order = await this.repository.findById(orderId);
    if (!order || order.purpose !== ProviderOrderPurpose.OFF_RAMP || order.status !== ProviderOrderStatus.PENDING) return;
    if (!order.depositAddress || !order.tokenAmount || order.depositStartedAt || remote.cryptoAmount === null) return;

    const amount = order.tokenAmount.toFixed();
    if (!this.sameAmount(remote.cryptoAmount, amount)) {
      this.logger.warn(`Off-ramp ${order.id}: Transak asks for ${remote.cryptoAmount} TRNSK, not the ${amount} confirmed; refused`);
      await this.settle(order.accountId, order.id, ProviderOrderStatus.FAILED, remote.status);
      return;
    }

    if (!(await this.claimDeposit(order.id))) return;

    let txHash: string;
    try {
      txHash = await this.walletService.sendFrom(order.wallet.id, order.depositAddress, amount);
    } catch (error) {
      // Nearly every failure comes before the broadcast (balance, gas, estimate), so the claim is given back.
      // A network failure during the broadcast itself could hide a sent transfer; Transak's status shows it.
      await this.repository.releaseDeposit(order.id);
      // Not enough TRNSK, or the token refused it: retrying won't help. Anything else is retried by the sweep.
      if (!(error instanceof ConflictException)) throw error;
      this.logger.warn(`Off-ramp ${order.id}: deposit refused (${error.message}); order failed`);
      await this.settle(order.accountId, order.id, ProviderOrderStatus.FAILED, remote.status);
      return;
    }

    // The account that confirmed the withdrawal authorised this transfer.
    await this.recordDeposit(order.accountId, order, txHash);
  }

  /** Waits for deposits started after webhooks: before shutdown, and in tests. */
  async depositsSent(): Promise<void> {
    await Promise.all(this.deposits);
  }

  async onModuleDestroy(): Promise<void> {
    await this.depositsSent();
  }

  /**
   * The periodic check, since Transak sends each webhook once: every linked PENDING order is refreshed (and a
   * ready deposit sent, or retried), and an on-ramp never linked within the hour is cancelled.
   */
  async sweep(now = new Date()): Promise<void> {
    for (const { id, externalOrderRef } of await this.repository.findPendingLinked()) {
      try {
        const remote = await this.refresh(id, externalOrderRef!);
        if (remote) await this.sendDeposit(id, remote);
      } catch (error) {
        this.logger.warn(`Provider order ${id} could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    for (const { id, accountId } of await this.repository.findUnlinkedOnRamp(new Date(now.getTime() - UNLINKED_ON_RAMP_TTL_MS))) {
      await this.settle(accountId, id, ProviderOrderStatus.CANCELLED, null);
    }
  }

  // ── Creating ──

  @Transactional()
  private async createOrder(accountId: string, wallet: OrderWallet, input: NewOrder, organizationId?: string): Promise<ProviderOrderDetail> {
    const order = await this.repository.create({
      accountId,
      walletId: wallet.id,
      purpose: input.purpose,
      mode: ProviderMode.SANDBOX,
      provider: TRANSAK_PROVIDER,
      fiatAmount: input.fiatAmount,
      fiatCurrency: this.config.get('TRANSAK_FIAT_CURRENCY', { infer: true }),
      tokenAmount: input.tokenAmount,
    });

    await this.domainEvents.emit({
      log: {
        action: 'PROVIDER_ORDER_CREATED',
        actorId: accountId,
        subjectType: 'ProviderOrder',
        subjectId: order.id,
        safeAfter: {
          purpose: order.purpose,
          status: 'PENDING',
          fiatAmount: input.fiatAmount ?? null,
          fiatCurrency: order.fiatCurrency,
          tokenAmount: input.tokenAmount ?? null,
        },
      },
      // Someone moved the organization's funds: its other wallet holders hear who.
      notify: organizationId
        ? [
            {
              type: 'ORGANIZATION_WITHDRAWAL_STARTED',
              to: [recipients.roles(organizationId, 'ORG_ADMIN', 'LEAD_COORDINATOR')],
              subjectType: 'Organization',
              subjectId: organizationId,
              params: { tokenAmount: input.tokenAmount!, memberName: await this.notices.displayName(accountId) },
            },
          ]
        : [],
    });

    return order;
  }

  // Outside any transaction: the order is committed before Transak hears of it, so a webhook always finds it.
  private async openWidget(
    actorId: string,
    order: ProviderOrderDetail,
    request: Omit<WidgetUrlRequest, 'partnerOrderId' | 'fiatCurrency'>,
  ): Promise<RampSessionResponseDto> {
    let widgetUrl: string;
    try {
      widgetUrl = await this.transak.createWidgetUrl({ ...request, partnerOrderId: order.id, fiatCurrency: order.fiatCurrency });
    } catch (error) {
      // Transak never got the order, so it can't complete.
      await this.settle(actorId, order.id, ProviderOrderStatus.FAILED, null);
      throw error;
    }

    return {
      order: toProviderOrder(order),
      widgetUrl,
      widgetUrlExpiresAt: new Date(Date.now() + WIDGET_URL_TTL_MS).toISOString(),
    };
  }

  // ── Transak's reports ──

  @Transactional()
  private async applyReport(
    order: ProviderOrderDetail,
    remote: TransakOrder,
    status: ProviderOrderStatus,
    delivery: { tokenAmount: string; txHash: string } | undefined,
  ): Promise<void> {
    await this.repository.lock(order.id);
    const current = await this.repository.findById(order.id);
    if (!current) return;

    // The first report links the orders; a report for a different Transak order is ignored.
    if (current.externalOrderRef === null) {
      if (!(await this.repository.link(order.id, remote.id))) return;
    } else if (current.externalOrderRef !== remote.id) {
      return;
    }

    if (current.status !== ProviderOrderStatus.PENDING) return;
    await this.repository.recordReport(order.id, this.toReport(current, remote));

    if (status !== ProviderOrderStatus.PENDING) {
      await this.settle(current.accountId, order.id, status, remote.status, delivery?.tokenAmount, delivery?.txHash);
    }
  }

  private toReport(order: ProviderOrderDetail, remote: TransakOrder): ProviderReport {
    const report: ProviderReport = { providerStatus: remote.status.slice(0, 50) };
    if (order.purpose !== ProviderOrderPurpose.OFF_RAMP) return report;

    // The payout Transak quoted, in its currency's cents.
    if (remote.fiatAmount !== null) report.fiatAmount = new Prisma.Decimal(remote.fiatAmount).toDecimalPlaces(2).toFixed(2);
    // Where the TRNSK goes. Never our own wallet: an address equal to it is the sending wallet echoed back.
    // Which order field carries the deposit address is to be confirmed in staging.
    const address = remote.walletAddress;
    if (!order.depositAddress && address && isAddress(address) && address.toLowerCase() !== order.wallet.address.toLowerCase()) {
      report.depositAddress = address;
    }
    return report;
  }

  /** PENDING → a final status, logged once; a second report or the sweep finds it already settled. */
  @Transactional()
  private async settle(
    actorId: string,
    orderId: string,
    status: SettledStatus,
    providerStatus: string | null,
    tokenAmount?: string,
    deliveryTxHash?: string,
  ): Promise<void> {
    if (!(await this.repository.settle(orderId, status, tokenAmount, deliveryTxHash))) return;
    await this.domainEvents.emit({
      log: {
        action: 'PROVIDER_ORDER_UPDATED',
        actorId,
        subjectType: 'ProviderOrder',
        subjectId: orderId,
        safeBefore: { status: 'PENDING' },
        safeAfter: { status, providerStatus, tokenAmount: tokenAmount ?? null },
      },
      notify: await this.settledNotices(orderId, status),
    });
  }

  // An organization withdrawal's outcome reaches its wallet holders; personal orders are shown on the wallet page only.
  private async settledNotices(orderId: string, status: SettledStatus): Promise<NotifySpecInput[]> {
    const order = await this.repository.findById(orderId);
    const organizationId = order?.wallet.organizationId;
    if (!order || !organizationId || order.purpose !== ProviderOrderPurpose.OFF_RAMP || !order.tokenAmount) return [];
    return [
      {
        type: status === ProviderOrderStatus.CONFIRMED ? 'ORGANIZATION_WITHDRAWAL_PAID_OUT' : 'ORGANIZATION_WITHDRAWAL_FAILED',
        to: [recipients.roles(organizationId, 'ORG_ADMIN', 'LEAD_COORDINATOR')],
        subjectType: 'Organization',
        subjectId: organizationId,
        params: { tokenAmount: this.chainService.fromUnits(this.chainService.toUnits(order.tokenAmount.toFixed())) },
      },
    ];
  }

  // ── Deposit ──

  private depositInBackground(orderId: string, remote: TransakOrder): void {
    // Its own live scope: the request that started it has already been answered.
    const run = this.live
      .scope(() => this.sendDeposit(orderId, remote))
      .catch((error: unknown) => this.logger.warn(`Off-ramp ${orderId}: deposit not sent yet: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => this.deposits.delete(run));
    this.deposits.add(run);
  }

  // Transak may write 40 as "40.0"; anything not a TRNSK amount at all is not ours.
  private sameAmount(asked: string, confirmed: string): boolean {
    try {
      return this.chainService.toUnits(asked) === this.chainService.toUnits(confirmed);
    } catch {
      return false;
    }
  }

  @Transactional()
  private async claimDeposit(orderId: string): Promise<boolean> {
    await this.repository.lock(orderId);
    return this.repository.claimDeposit(orderId, new Date());
  }

  @Transactional()
  private async recordDeposit(actorId: string, order: ProviderOrderDetail, txHash: string): Promise<void> {
    if (!(await this.repository.setDeposit(order.id, txHash))) return;
    await this.domainEvents.emit({
      log: {
        action: 'OFF_RAMP_DEPOSIT_SENT',
        actorId,
        subjectType: 'ProviderOrder',
        subjectId: order.id,
        safeAfter: { tokenAmount: this.chainService.fromUnits(this.chainService.toUnits(order.tokenAmount!.toFixed())), depositTxHash: txHash.toLowerCase() },
      },
    });
  }
}
