import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { ProviderOrderPurpose, SettlementStatus } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

const organizationParty = { select: { id: true, name: true, logoKey: true } } as const;

// Confirmed donations only: pending and failed ones are not money that moved.
const donationWhere = { status: SettlementStatus.CONFIRMED } satisfies Prisma.DonationWhereInput;

const donationSelect = {
  id: true,
  tokenAmount: true,
  confirmedAt: true,
  transfer: { select: { chainTxHash: true, recipientWallet: { select: { network: true } } } },
  item: {
    select: {
      id: true,
      description: true,
      request: { select: { id: true, title: true, event: { select: { id: true, title: true } } } },
      fundsRecipientWallet: { select: { organization: organizationParty } },
    },
  },
} satisfies Prisma.DonationSelect;

// Cash-outs whose TRNSK has left for Transak, from wallets that receive donations (a funds item names them). A
// wallet that only ever bought and sold its own TRNSK is a donor's, and stays private.
const cashOutWhere = {
  purpose: ProviderOrderPurpose.OFF_RAMP,
  depositTxHash: { not: null },
  wallet: { fundedItems: { some: {} } },
} satisfies Prisma.ProviderOrderWhereInput;

const cashOutSelect = {
  id: true,
  tokenAmount: true,
  depositTxHash: true,
  depositStartedAt: true,
  status: true,
  providerStatus: true,
  fiatAmount: true,
  fiatCurrency: true,
  wallet: { select: { network: true, organization: organizationParty } },
} satisfies Prisma.ProviderOrderSelect;

export type MoneyTrailDonation = Prisma.DonationGetPayload<{ select: typeof donationSelect }>;
export type MoneyTrailCashOut = Prisma.ProviderOrderGetPayload<{ select: typeof cashOutSelect }>;

@Injectable()
export class MoneyTrailRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  /** The newest `take` of each kind; the service merges them, so a page never needs more than offset + limit of each. */
  async newest(take: number) {
    const [donations, cashOuts, donationTotal, cashOutTotal] = await Promise.all([
      this.txHost.tx.donation.findMany({ where: donationWhere, orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }], take, select: donationSelect }),
      this.txHost.tx.providerOrder.findMany({ where: cashOutWhere, orderBy: [{ depositStartedAt: 'desc' }, { id: 'desc' }], take, select: cashOutSelect }),
      this.txHost.tx.donation.count({ where: donationWhere }),
      this.txHost.tx.providerOrder.count({ where: cashOutWhere }),
    ]);
    return { donations, cashOuts, total: donationTotal + cashOutTotal };
  }

  /** One entry, only while it is on the trail (a confirmed donation, or a recipient's sent cash-out). */
  donation(id: string) {
    return this.txHost.tx.donation.findFirst({ where: { ...donationWhere, id }, select: donationSelect });
  }

  cashOut(id: string) {
    return this.txHost.tx.providerOrder.findFirst({ where: { ...cashOutWhere, id }, select: cashOutSelect });
  }

  /** Each donation's DONATION_CONFIRMED entry, which links it to its anchor proof. */
  async confirmationActivities(donationIds: string[]): Promise<Map<string, string>> {
    if (donationIds.length === 0) return new Map();
    const rows = await this.txHost.tx.activityLog.findMany({
      where: { action: 'DONATION_CONFIRMED', subjectType: 'Donation', subjectId: { in: donationIds } },
      select: { id: true, subjectId: true },
    });
    return new Map(rows.map((row) => [row.subjectId, row.id]));
  }
}
