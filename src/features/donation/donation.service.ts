import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Transactional } from '@nestjs-cls/transactional';
import type { Env } from '../../config/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  EventStatus,
  ItemType,
  RequestItemStatus,
} from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { ChainService } from '../chain/chain.service.js';
import { StorageService } from '../storage/storage.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import type { NotifySpecInput } from '../notification/notification.service.js';
import { NoticeContext } from '../notification/notice-context.js';
import { targetsMet } from '../request/request.notices.js';
import { recipients } from '../notification/recipients.js';
import type { CreateDonationDto } from './dto/create-donation.dto.js';
import type {
  DonationResponseDto,
  ListMyDonationsQueryDto,
  ListMyDonationsResponseDto,
} from './dto/donation-response.dto.js';
import { toDonationResponse } from './donation.mappers.js';
import { DonationRepository } from './donation.repository.js';

// A PENDING donation with no hash this long after creation was never broadcast (the server stopped mid-send).
const NEVER_SENT_AFTER_MS = 10 * 60_000;

type Pending = { donationId: string; transferId: string; itemId: string };

@Injectable()
export class DonationService {
  private readonly logger = new Logger(DonationService.name);
  private readonly receiptTimeoutMs: number;

  constructor(
    private readonly repository: DonationRepository,
    private readonly chainService: ChainService,
    private readonly walletService: WalletService,
    private readonly domainEvents: DomainEventService,
    private readonly storageService: StorageService,
    private readonly notices: NoticeContext,
    config: ConfigService<Env, true>,
  ) {
    this.receiptTimeoutMs = config.get('DONATION_RECEIPT_TIMEOUT_MS', {
      infer: true,
    });
  }

  /**
   * Donates TRNSK from the donor's personal wallet to a funds item's recipient. Three steps, so a slow
   * Sepolia never holds the item lock: reserve (checks and PENDING rows, committed), send and wait for the
   * receipt (no transaction), settle (confirm or fail, in a short transaction). A receipt still missing
   * after the wait leaves the donation PENDING for the sweep.
   */
  async donate(
    auth: AuthenticatedSession,
    requestId: string,
    itemId: string,
    { amount }: CreateDonationDto,
  ): Promise<DonationResponseDto> {
    const pending = await this.reserve(auth, requestId, itemId, amount);

    let txHash: string;
    try {
      txHash = await this.walletService.sendFrom(
        pending.senderWalletId,
        pending.recipientAddress,
        amount,
      );
    } catch (error) {
      // Never broadcast (refused, or the chain unreachable): free the item's share and say why.
      await this.settle(auth.accountId, pending, 'FAILED', null);
      throw error;
    }
    await this.repository.setTxHash(pending.transferId, txHash);

    const status = await this.chainService.waitForReceipt(txHash);
    if (status !== 'PENDING')
      await this.settle(auth.accountId, pending, status, txHash);

    return this.view(pending.donationId);
  }

  /** The donor's own donations; without a status, all of them. */
  async listMine(
    auth: AuthenticatedSession,
    query: ListMyDonationsQueryDto,
  ): Promise<ListMyDonationsResponseDto> {
    const { items, total } = await this.repository.findManyForDonor(
      auth.accountId,
      query.status && [query.status],
      query,
    );
    return {
      items: items.map((d) => toDonationResponse(d, this.storageService.media)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** One of the donor's own donations, polled by the page while it is PENDING. Anyone else's is 404. */
  async getMine(
    auth: AuthenticatedSession,
    donationId: string,
  ): Promise<DonationResponseDto> {
    const donation = await this.repository.findDonation(donationId);
    if (!donation || donation.donorId !== auth.accountId)
      throw new NotFoundException('Donation not found');
    return toDonationResponse(donation, this.storageService.media);
  }

  /**
   * Settles donations left PENDING: a receipt that arrived late confirms or fails it; a donation that was
   * never broadcast fails. Run by DonationSweeper; e2e tests call it directly.
   */
  async sweep(now = new Date()): Promise<void> {
    const stale = await this.repository.findStalePending(
      new Date(now.getTime() - 2 * this.receiptTimeoutMs),
    );
    for (const donation of stale) {
      const pending = {
        donationId: donation.id,
        transferId: donation.transfer.id,
        itemId: donation.itemId,
      };
      const { chainTxHash } = donation.transfer;
      try {
        if (!chainTxHash) {
          if (
            now.getTime() - donation.createdAt.getTime() >
            NEVER_SENT_AFTER_MS
          )
            await this.settle(donation.donorId, pending, 'FAILED', null);
          continue;
        }
        const status = await this.chainService.waitForReceipt(chainTxHash, 1);
        if (status !== 'PENDING')
          await this.settle(donation.donorId, pending, status, chainTxHash);
      } catch (error) {
        // One unreachable receipt must not stop the rest; the next sweep tries again.
        this.logger.warn(
          `Could not settle donation ${donation.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  @Transactional()
  private async reserve(
    auth: AuthenticatedSession,
    requestId: string,
    itemId: string,
    amount: string,
  ) {
    const item = await this.repository.findItem(itemId);
    if (!item || item.request.id !== requestId)
      throw new NotFoundException('Item not found');
    if (item.type !== ItemType.FUNDS || !item.fundsRecipientWallet)
      throw new BadRequestException('Only a funds item takes donations');
    if (item.request.event && item.request.event.status !== EventStatus.ACTIVE)
      throw new ConflictException('This event is not active');
    if (item.status !== RequestItemStatus.OPEN)
      throw new ConflictException('This item no longer needs donations');

    // The requester doesn't donate to its own request (2026-11-26); @Roles('MEMBER') keeps the admin out.
    const { submittedById, requestingOrganizationId } = item.request;
    const isRequester = requestingOrganizationId
      ? await this.repository.isActiveMember(
          auth.accountId,
          requestingOrganizationId,
        )
      : submittedById === auth.accountId;
    if (isRequester)
      throw new ForbiddenException('You cannot donate to your own request');

    const donorWallet = await this.repository.findPersonalWallet(
      auth.accountId,
    );
    if (!donorWallet) throw new ConflictException('Your account has no wallet');

    // Exact decimals, under the lock: two donations at once can't both fit into what is left.
    await this.repository.lockItem(itemId);
    const wanted = new Prisma.Decimal(amount);
    const remaining = item.targetQuantity.minus(
      await this.repository.heldForItem(itemId),
    );
    if (wanted.gt(remaining))
      throw new ConflictException('More than the item still needs');

    // Tokens promised to a withdrawal under way are not the donor's to give.
    const { trnsk } = await this.walletService.spendable(donorWallet);
    if (wanted.gt(trnsk))
      throw new ConflictException(
        'Not enough TRNSK in your wallet; add funds first',
      );

    const donation = await this.repository.createPending({
      itemId,
      donorId: auth.accountId,
      senderWalletId: donorWallet.id,
      recipientWalletId: item.fundsRecipientWallet.id,
      tokenAmount: amount,
    });

    await this.domainEvents.emit({
      log: {
        action: 'DONATION_CREATED',
        actorId: auth.accountId,
        subjectType: 'Donation',
        subjectId: donation.id,
        safeAfter: { itemId, tokenAmount: amount, status: 'PENDING' },
      },
    });

    return {
      donationId: donation.id,
      transferId: donation.transferId,
      itemId,
      senderWalletId: donorWallet.id,
      recipientAddress: item.fundsRecipientWallet.address,
    };
  }

  /** Shared by donate and the sweep. confirm and fail are conditional, so whichever path comes second does nothing. */
  @Transactional()
  private async settle(
    actorId: string,
    pending: Pending,
    status: 'CONFIRMED' | 'FAILED',
    txHash: string | null,
  ): Promise<void> {
    if (status === 'FAILED') {
      if (!(await this.repository.fail(pending.donationId, pending.transferId)))
        return;
      await this.domainEvents.emit({
        log: {
          action: 'DONATION_FAILED',
          actorId,
          subjectType: 'Donation',
          subjectId: pending.donationId,
          safeBefore: { status: 'PENDING' },
          safeAfter: { status: 'FAILED', chainTxHash: txHash },
        },
      });
      return;
    }

    await this.repository.lockItem(pending.itemId);
    if (
      !(await this.repository.confirm(
        pending.donationId,
        pending.transferId,
        new Date(),
      ))
    )
      return;
    const { itemMet, requestMet } = await this.repository.markTargetMet(
      pending.itemId,
    );
    await this.domainEvents.emit({
      log: {
        action: 'DONATION_CONFIRMED',
        actorId,
        subjectType: 'Donation',
        subjectId: pending.donationId,
        safeBefore: { status: 'PENDING' },
        safeAfter: {
          status: 'CONFIRMED',
          chainTxHash: txHash!,
          itemTargetMet: itemMet,
          requestTargetMet: requestMet,
        },
      },
      notify: await this.noticesFor(
        pending.donationId,
        pending.itemId,
        itemMet,
        requestMet,
      ),
    });
  }

  // The recipient hears of the donation; it and the event lead hear when it met the item's or request's target.
  private async noticesFor(
    donationId: string,
    itemId: string,
    itemMet: boolean,
    requestMet: boolean,
  ): Promise<NotifySpecInput[]> {
    const [tokenAmount, item] = await Promise.all([
      this.repository.tokenAmountOf(donationId),
      this.notices.item(itemId),
    ]);
    const requester = recipients.requester(item.requester);
    const subject = {
      subjectType: 'AidRequest',
      subjectId: item.requestId,
    } as const;
    const names = {
      requestTitle: item.requestTitle,
      itemDescription: item.itemDescription,
    };

    const notices: NotifySpecInput[] = [
      {
        type: 'DONATION_RECEIVED',
        to: [requester],
        ...subject,
        params: { ...names, tokenAmount: tokenAmount.toFixed() },
      },
    ];
    notices.push(...targetsMet(item, itemMet, requestMet));
    return notices;
  }

  private async view(donationId: string): Promise<DonationResponseDto> {
    const donation = await this.repository.findDonation(donationId);
    if (!donation) throw new NotFoundException('Donation not found');
    return toDonationResponse(donation, this.storageService.media);
  }
}
