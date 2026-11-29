import { Injectable } from '@nestjs/common';
import { StorageService } from '../../storage/storage.service.js';
import type { ListMoneyTrailQueryDto, ListMoneyTrailResponseDto, MoneyTrailEntryDto } from '../dto/money-trail.dto.js';
import { type MoneyTrailCashOut, type MoneyTrailDonation, MoneyTrailRepository } from './money-trail.repository.js';

// Stored decimals carry trailing zeros ("150.000000000000000000"); responses don't.
const trim = (amount: { toFixed(): string }) => {
  const fixed = amount.toFixed();
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
};

type Organization = { id: string; name: string; logoKey: string | null } | null;

/**
 * The public money trail (S7): confirmed donations and recipients' cash-outs, newest first, each with its Sepolia
 * transaction. Built only from records already public on-chain; on-ramps and donors never appear.
 */
@Injectable()
export class MoneyTrailService {
  constructor(
    private readonly repository: MoneyTrailRepository,
    private readonly storage: StorageService,
  ) {}

  async list({ limit, offset }: ListMoneyTrailQueryDto): Promise<ListMoneyTrailResponseDto> {
    const { donations, cashOuts, total } = await this.repository.newest(offset + limit);
    const activities = await this.repository.confirmationActivities(donations.map((d) => d.id));

    const entries = [...donations.map((d) => this.toDonation(d, activities.get(d.id) ?? null)), ...cashOuts.map((c) => this.toCashOut(c))]
      .sort((a, b) => (a.at === b.at ? b.id.localeCompare(a.id) : b.at.localeCompare(a.at)))
      .slice(offset, offset + limit);
    return { items: entries, total, limit, offset };
  }

  /** One entry by "DONATION:<id>" or "CASH_OUT:<id>", for a live push; null when it isn't on the trail. */
  async entry(key: string): Promise<MoneyTrailEntryDto | null> {
    const [kind, id] = key.split(':');
    if (kind === 'DONATION') {
      const donation = await this.repository.donation(id);
      if (!donation) return null;
      const activities = await this.repository.confirmationActivities([id]);
      return this.toDonation(donation, activities.get(id) ?? null);
    }
    const cashOut = kind === 'CASH_OUT' ? await this.repository.cashOut(id) : null;
    return cashOut && this.toCashOut(cashOut);
  }

  private party(organization: Organization) {
    // A member is never named (2026-11-26).
    return organization
      ? { type: 'ORGANIZATION' as const, organization: { id: organization.id, name: organization.name, logoUrl: this.storage.mediaUrl(organization.logoKey) } }
      : { type: 'MEMBER' as const };
  }

  private toDonation(donation: MoneyTrailDonation, activityId: string | null): MoneyTrailEntryDto {
    const { item, transfer } = donation;
    return {
      kind: 'DONATION',
      id: donation.id,
      at: donation.confirmedAt!.toISOString(),
      tokenAmount: trim(donation.tokenAmount),
      network: transfer.recipientWallet.network,
      chainTxHash: transfer.chainTxHash!,
      item: { id: item.id, description: item.description },
      request: { id: item.request.id, title: item.request.title },
      event: item.request.event,
      recipient: this.party(item.fundsRecipientWallet?.organization ?? null),
      activityId,
    };
  }

  private toCashOut(order: MoneyTrailCashOut): MoneyTrailEntryDto {
    return {
      kind: 'CASH_OUT',
      id: order.id,
      at: order.depositStartedAt!.toISOString(),
      tokenAmount: trim(order.tokenAmount!),
      network: order.wallet.network,
      depositTxHash: order.depositTxHash!,
      sender: this.party(order.wallet.organization),
      status: order.status,
      providerStatus: order.providerStatus,
      fiatAmount: order.fiatAmount?.toFixed(2) ?? null,
      fiatCurrency: order.fiatCurrency,
      payoutEvidence: 'PROVIDER_REPORTED_SIMULATED',
    };
  }
}
