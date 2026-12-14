import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AidRequestStatus,
  CommitmentStatus,
  EventAssignmentStatus,
  EventStatus,
  ItemType,
  MissionStatus,
  ParticipationRole,
  ProviderOrderPurpose,
  ProviderOrderStatus,
  RequestItemStatus,
  SettlementStatus,
  VolunteerAssignmentStatus,
} from '../../generated/prisma/enums.js';
import { ChainService } from '../chain/chain.service.js';
import { StorageService } from '../storage/storage.service.js';
import type {
  ContributionReportDto,
  EventCoordinationReportDto,
  EventTransparencyReportDto,
  InventoryReportDto,
  OrganizationProfileDto,
  PublicLedgerDto,
  PublicLedgerQueryDto,
  WalletStatementDto,
} from './dto/report.dto.js';
import { PUBLIC_LEDGER_ACTIONS } from './dto/report.dto.js';
import {
  amount,
  countBy,
  hoursBetween,
  median,
  MinuteCache,
  publicCount,
  share,
  Tally,
  ZERO,
} from './report.helpers.js';
import { type EventData, ReportRepository } from './report.repository.js';

const ASSIGNMENT_STATUSES = Object.values(EventAssignmentStatus);
const MISSION_STATUSES = Object.values(MissionStatus);
const NEED_KEYS = [
  'requested',
  'committed',
  'completed',
  'stillNeeded',
] as const;
const STOCK_KEYS = ['declared', 'allocated', 'delivered', 'left'] as const;

type Item = EventData['requests'][number]['items'][number];

/**
 * The S8 reports: read-only snapshots calculated when asked for. Signed-in reports (R1–R4) are for the roles their
 * routes name; public ones (T1–T3) name organizations, never members, suppress counts of 1–2 members, carry no
 * free text, and are kept for a minute. Quantities are added only within one category and unit.
 */
@Injectable()
export class ReportService {
  private readonly publicCache = new MinuteCache<unknown>();

  constructor(
    private readonly repository: ReportRepository,
    private readonly chainService: ChainService,
    private readonly storage: StorageService,
  ) {}

  // ── R1 Event coordination ──

  /** For the event's lead organization (the route checked the role) or, with organizationId null, the system admin. */
  async eventCoordination(
    eventId: string,
    organizationId: string | null,
  ): Promise<EventCoordinationReportDto> {
    const event = await this.repository.findEventData(eventId);
    if (!event) throw new NotFoundException('Event not found');
    const lead = event.participations.find(
      (p) => p.role === ParticipationRole.LEAD,
    );
    if (organizationId !== null && lead?.organization.id !== organizationId)
      throw new ForbiddenException(
        "Only the event's lead organization can see this report",
      );

    const items = event.requests.flatMap((r) =>
      r.items.map((item) => ({ item, request: r })),
    );
    const needs = new Tally(NEED_KEYS);
    let fundsTarget = ZERO;
    let donated = ZERO;
    let donations = 0;
    const shortages: EventCoordinationReportDto['shortages'] = [];
    const toCommitment: number[] = [];
    const toCompletion: number[] = [];

    for (const { item, request } of items) {
      const committed = sumCommitments(item, CommitmentStatus.ACTIVE);
      const completed = sumCommitments(item, CommitmentStatus.COMPLETED);
      const given = item.donations.reduce(
        (total, d) => total.plus(d.tokenAmount),
        ZERO,
      );
      let stillNeeded: Prisma.Decimal;
      if (item.type === ItemType.FUNDS) {
        fundsTarget = fundsTarget.plus(item.targetQuantity);
        donated = donated.plus(given);
        donations += item.donations.length;
        stillNeeded = Prisma.Decimal.max(
          ZERO,
          item.targetQuantity.minus(given),
        );
      } else {
        stillNeeded = Prisma.Decimal.max(
          ZERO,
          item.targetQuantity.minus(committed).minus(completed),
        );
        needs
          .add(item.category, item.unit, 'requested', item.targetQuantity)
          .add(item.category, item.unit, 'committed', committed)
          .add(item.category, item.unit, 'completed', completed)
          .add(
            item.category,
            item.unit,
            'stillNeeded',
            item.status === RequestItemStatus.OPEN ? stillNeeded : ZERO,
          );
      }
      if (item.status === RequestItemStatus.OPEN && stillNeeded.gt(0)) {
        shortages.push({
          itemId: item.id,
          itemDescription: item.description,
          requestId: request.id,
          requestTitle: request.title,
          place: request.location.name,
          category: item.category,
          unit: item.unit,
          stillNeeded: amount(stillNeeded),
          waitingSince: item.createdAt.toISOString(),
        });
      }
      const first = firstTimes(item);
      if (first.commitment)
        toCommitment.push(hoursBetween(item.createdAt, first.commitment));
      if (first.completion)
        toCompletion.push(hoursBetween(item.createdAt, first.completion));
    }

    const commitments = items.flatMap(({ item }) => item.commitments);
    const offers = commitments.flatMap(
      (c) => c.mission?.volunteerAssignments ?? [],
    );
    const assignments = event.participations.flatMap((p) =>
      p.stockContributions.flatMap((s) => s.assignments),
    );

    return {
      asOf: new Date().toISOString(),
      event: {
        id: event.id,
        title: event.title,
        status: event.status,
        lead: lead ? this.organization(lead.organization) : null,
      },
      requests: countBy(
        Object.values(AidRequestStatus),
        event.requests.map((r) => r.status),
      ),
      itemsStillNeeded: shortages.length,
      needs: needs.list(),
      funds: {
        target: amount(fundsTarget),
        donated: amount(donated),
        donations,
      },
      shortages: shortages.slice(0, 50),
      proposals: countBy(
        ASSIGNMENT_STATUSES,
        assignments.map((a) => a.status),
      ),
      missions: countBy(
        MISSION_STATUSES,
        commitments.flatMap((c) => (c.mission ? [c.mission.status] : [])),
      ),
      volunteers: {
        offered: new Set(offers.map((o) => o.membershipId)).size,
        accepted: new Set(
          offers
            .filter((o) => o.status === VolunteerAssignmentStatus.ACCEPTED)
            .map((o) => o.membershipId),
        ).size,
      },
      organizations: event.participations.map((p) => ({
        organization: this.organization(p.organization),
        role: p.role,
        stock: stockOf(p.stockContributions),
      })),
      timing: {
        medianHoursToFirstCommitment: median(toCommitment),
        medianHoursToFirstCompletion: median(toCompletion),
      },
    };
  }

  // ── R2 Organization contribution ──

  async contribution(organizationId: string): Promise<ContributionReportDto> {
    const participations =
      await this.repository.findContribution(organizationId);
    const volunteersOverall = new Set<string>();
    let missionsCompleted = 0;
    let proposalsAnswered = 0;

    const events = participations.map((p) => {
      const assignments = p.stockContributions.flatMap((s) => s.assignments);
      const missions = assignments.flatMap((a) =>
        a.commitment?.mission ? [a.commitment.mission] : [],
      );
      const volunteers = new Set(
        missions.flatMap((m) =>
          m.volunteerAssignments
            .filter((v) => v.status === VolunteerAssignmentStatus.ACCEPTED)
            .map((v) => v.membershipId),
        ),
      );
      for (const v of volunteers) volunteersOverall.add(v);
      const missionCounts = countBy(
        MISSION_STATUSES,
        missions.map((m) => m.status),
      );
      const proposalCounts = countBy(
        ASSIGNMENT_STATUSES,
        assignments.map((a) => a.status),
      );
      missionsCompleted += missionCounts.COMPLETED;
      proposalsAnswered +=
        proposalCounts.OWNER_ACCEPTED + proposalCounts.OWNER_REJECTED;
      return {
        event: p.event,
        role: p.role,
        stock: stockOf(p.stockContributions),
        proposals: proposalCounts,
        missions: missionCounts,
        volunteersDeployed: volunteers.size,
      };
    });

    return {
      asOf: new Date().toISOString(),
      totals: {
        events: events.length,
        missionsCompleted,
        volunteersDeployed: volunteersOverall.size,
        proposalsAnswered,
      },
      events,
    };
  }

  // ── R3 Inventory ──

  async inventory(organizationId: string): Promise<InventoryReportDto> {
    const rows = await this.repository.findInventory(organizationId);
    const byCategory = new Tally(['available'] as const);
    const belowAlertLevel: InventoryReportDto['belowAlertLevel'] = [];

    const movement = rows.map((row) => {
      byCategory.add(
        row.category,
        row.unit,
        'available',
        row.availableQuantity,
      );
      if (
        row.lowStockThreshold !== null &&
        row.availableQuantity.lte(row.lowStockThreshold) // at or below, as the alert level is defined
      ) {
        belowAlertLevel.push({
          inventoryId: row.id,
          name: row.name,
          place: row.location.name,
          unit: row.unit,
          available: amount(row.availableQuantity),
          lowStockThreshold: amount(row.lowStockThreshold),
        });
      }
      const delivered = row.stockContributions
        .flatMap((s) => s.assignments)
        .filter((a) => a.commitment?.status === CommitmentStatus.COMPLETED)
        .reduce((total, a) => total.plus(a.commitment!.acceptedQuantity), ZERO);
      return {
        inventoryId: row.id,
        name: row.name,
        category: row.category,
        unit: row.unit,
        place: row.location.name,
        available: amount(row.availableQuantity),
        declaredToEvents: amount(
          row.stockContributions.reduce(
            (total, s) => total.plus(s.contributedQuantity),
            ZERO,
          ),
        ),
        inEventContributions: amount(
          row.stockContributions.reduce(
            (total, s) => total.plus(s.remainingQuantity),
            ZERO,
          ),
        ),
        deliveredThroughMissions: amount(delivered),
      };
    });

    return {
      asOf: new Date().toISOString(),
      totals: {
        rows: rows.length,
        belowAlertLevel: belowAlertLevel.length,
        places: new Set(rows.map((r) => r.location.id)).size,
      },
      belowAlertLevel,
      byCategory: byCategory.list(),
      movement,
    };
  }

  // ── R4 Wallet statement ──

  /** The route has checked who may see the wallet: its owner, or the organization's ORG_ADMINs and LEAD_COORDINATORs. */
  async walletStatement(
    owner: { accountId: string } | { organizationId: string },
  ): Promise<WalletStatementDto> {
    const wallet = await this.repository.findWallet(owner);
    if (!wallet) throw new NotFoundException('Wallet not found');
    const [transfers, orders, balance] = await Promise.all([
      this.repository.findTransfers(wallet.id),
      this.repository.findProviderOrders(wallet.id),
      this.chainService.balances(wallet.address).catch(() => null),
    ]);

    const entries: WalletStatementDto['entries'] = [];
    for (const t of transfers) {
      // A donation is the only transfer between our wallets; anything else (none today) is left out.
      if (!t.donation) continue;
      const outgoing = t.senderWalletId === wallet.id;
      entries.push({
        kind: outgoing ? 'DONATION_GIVEN' : 'DONATION_RECEIVED',
        id: t.id,
        at: (t.confirmedAt ?? t.createdAt).toISOString(),
        tokenAmount: amount(t.tokenAmount),
        direction: outgoing ? 'OUT' : 'IN',
        status: t.status,
        txHash: t.chainTxHash,
        donation: {
          itemDescription: t.donation.item.description,
          requestId: t.donation.item.request.id,
          requestTitle: t.donation.item.request.title,
        },
        fiat: null,
      });
    }
    for (const o of orders) {
      const onRamp = o.purpose === ProviderOrderPurpose.ON_RAMP;
      entries.push({
        kind: onRamp ? 'ADD_FUNDS' : 'WITHDRAWAL',
        id: o.id,
        at: o.createdAt.toISOString(),
        tokenAmount: o.tokenAmount ? amount(o.tokenAmount) : null,
        direction: onRamp ? 'IN' : 'OUT',
        status: o.status,
        txHash: onRamp ? o.deliveryTxHash : o.depositTxHash,
        donation: null,
        fiat: {
          amount: o.fiatAmount?.toFixed(2) ?? null,
          currency: o.fiatCurrency,
          label: 'PROVIDER_REPORTED_SIMULATED',
        },
      });
    }
    entries.sort((a, b) =>
      a.at === b.at ? b.id.localeCompare(a.id) : b.at.localeCompare(a.at),
    );

    // Totals count only what really moved: confirmed donations, delivered on-ramps, sent withdrawals.
    const total = (
      kind: WalletStatementDto['entries'][number]['kind'],
      moved: (e: WalletStatementDto['entries'][number]) => boolean,
    ) => {
      const counted = entries.filter(
        (e) => e.kind === kind && moved(e) && e.tokenAmount !== null,
      );
      return {
        count: counted.length,
        tokenAmount: amount(
          counted.reduce((sum, e) => sum.plus(e.tokenAmount!), ZERO),
        ),
      };
    };
    return {
      asOf: new Date().toISOString(),
      wallet: { address: wallet.address, network: wallet.network, balance },
      totals: {
        DONATION_RECEIVED: total(
          'DONATION_RECEIVED',
          (e) => e.status === SettlementStatus.CONFIRMED,
        ),
        DONATION_GIVEN: total(
          'DONATION_GIVEN',
          (e) => e.status === SettlementStatus.CONFIRMED,
        ),
        ADD_FUNDS: total(
          'ADD_FUNDS',
          (e) => e.status === ProviderOrderStatus.CONFIRMED,
        ),
        WITHDRAWAL: total('WITHDRAWAL', (e) => e.txHash !== null),
      },
      entries: entries.slice(0, 200),
    };
  }

  // ── T1 Event transparency ──

  eventTransparency(eventId: string): Promise<EventTransparencyReportDto> {
    return this.publicCache.get(`event:${eventId}`, () =>
      this.buildEventTransparency(eventId),
    ) as Promise<EventTransparencyReportDto>;
  }

  private async buildEventTransparency(
    eventId: string,
  ): Promise<EventTransparencyReportDto> {
    const event = await this.repository.findEventData(eventId);
    // As the public event page: only once the event has its lead.
    if (!event || event.status === EventStatus.AWAITING_LEAD)
      throw new NotFoundException('Event not found');
    const lead = event.participations.find(
      (p) => p.role === ParticipationRole.LEAD,
    );

    const items = event.requests.flatMap((r) => r.items);
    const aid = new Tally(['requested', 'delivered'] as const);
    const toOrganizations = new Map<
      string,
      {
        organization: EventData['participations'][number]['organization'];
        donated: Prisma.Decimal;
      }
    >();
    const memberRecipients = new Set<string>();
    let toMembers = ZERO;
    let fundsTarget = ZERO;
    let donated = ZERO;
    let donations = 0;
    let missionsCompleted = 0;
    let proofPhotos = 0;
    const toDelivery: number[] = [];
    const publicSubjects: string[] = [];

    for (const request of event.requests) {
      for (const item of request.items) {
        if (item.type === ItemType.FUNDS) {
          fundsTarget = fundsTarget.plus(item.targetQuantity);
          const given = item.donations.reduce(
            (total, d) => total.plus(d.tokenAmount),
            ZERO,
          );
          donated = donated.plus(given);
          donations += item.donations.length;
          publicSubjects.push(...item.donations.map((d) => d.id));
          const org = item.fundsRecipientWallet?.organization;
          if (org) {
            const row = toOrganizations.get(org.id) ?? {
              organization: org,
              donated: ZERO,
            };
            row.donated = row.donated.plus(given);
            toOrganizations.set(org.id, row);
          } else if (item.donations.length > 0) {
            toMembers = toMembers.plus(given);
            memberRecipients.add(request.submittedById);
          }
          continue;
        }
        const completed = item.commitments.filter(
          (c) => c.status === CommitmentStatus.COMPLETED,
        );
        aid
          .add(item.category, item.unit, 'requested', item.targetQuantity)
          .add(
            item.category,
            item.unit,
            'delivered',
            sumCommitments(item, CommitmentStatus.COMPLETED),
          );
        missionsCompleted += completed.length;
        proofPhotos += completed.reduce(
          (total, c) => total + (c.declaration?._count.proofs ?? 0),
          0,
        );
        publicSubjects.push(...completed.map((c) => c.id));
        const first = firstTimes(item).completion;
        if (first) toDelivery.push(hoursBetween(item.createdAt, first));
      }
    }

    const volunteers = new Set(
      items.flatMap((i) =>
        i.commitments.flatMap((c) =>
          (c.mission?.volunteerAssignments ?? [])
            .filter((v) => v.status === VolunteerAssignmentStatus.ACCEPTED)
            .map((v) => v.membershipId),
        ),
      ),
    );
    const acceptedAssignmentIds = await this.acceptedAssignmentIds(event);
    const [records, latest] = await Promise.all([
      this.repository.publicRecordsOf([
        ...publicSubjects,
        ...acceptedAssignmentIds,
      ]),
      this.repository.latestAnchor(),
    ]);

    return {
      asOf: new Date().toISOString(),
      event: {
        id: event.id,
        title: event.title,
        status: event.status,
        lead: lead ? this.organization(lead.organization) : null,
      },
      money: {
        donated: amount(donated),
        donations,
        fundsTarget: amount(fundsTarget),
        covered: share(donated, fundsTarget),
        toOrganizations: [...toOrganizations.values()].map((r) => ({
          organization: this.organization(r.organization),
          donated: amount(r.donated),
        })),
        toMembers: {
          donated: amount(toMembers),
          recipients: publicCount(memberRecipients.size),
        },
      },
      aid: {
        byCategory: aid.list(),
        itemsMet: items.filter((i) => i.status === RequestItemStatus.TARGET_MET)
          .length,
        items: items.filter((i) => i.status !== RequestItemStatus.CLOSED)
          .length,
        missionsCompleted,
        proofPhotos,
        medianHoursToFirstDelivery: median(toDelivery),
        memberRequests: publicCount(
          event.requests.filter((r) => r.requestingOrganizationId === null)
            .length,
        ),
        volunteers: publicCount(volunteers.size),
      },
      organizations: event.participations.map((p) => {
        const own = p.stockContributions.flatMap((s) => s.assignments);
        const stock = new Tally(['declared', 'delivered'] as const);
        for (const s of p.stockContributions) {
          stock.add(
            s.inventory.category,
            s.inventory.unit,
            'declared',
            s.contributedQuantity,
          );
          for (const a of s.assignments) {
            if (a.commitment?.status === CommitmentStatus.COMPLETED)
              stock.add(
                s.inventory.category,
                s.inventory.unit,
                'delivered',
                a.commitment.acceptedQuantity,
              );
          }
        }
        return {
          organization: this.organization(p.organization),
          role: p.role,
          stock: stock.list(),
          proposalsAccepted: own.filter(
            (a) => a.status === EventAssignmentStatus.OWNER_ACCEPTED,
          ).length,
          proposalsRejected: own.filter(
            (a) => a.status === EventAssignmentStatus.OWNER_REJECTED,
          ).length,
        };
      }),
      integrity: {
        publicRecords: records.total,
        anchored: records.anchored,
        latestAnchor: latest?.anchoredAt
          ? {
              batchNumber: latest.number,
              anchoredAt: latest.anchoredAt.toISOString(),
              chainTxHash: latest.chainTxHash,
            }
          : null,
      },
    };
  }

  // The accepted proposals' ids are not in the event read; fetched for the integrity count.
  private async acceptedAssignmentIds(event: EventData): Promise<string[]> {
    const itemIds = event.requests.flatMap((r) => r.items.map((i) => i.id));
    return this.repository.acceptedAssignmentIds(itemIds);
  }

  // ── T2 Organization profile ──

  organizationProfile(organizationId: string): Promise<OrganizationProfileDto> {
    return this.publicCache.get(`organization:${organizationId}`, () =>
      this.buildOrganizationProfile(organizationId),
    ) as Promise<OrganizationProfileDto>;
  }

  private async buildOrganizationProfile(
    organizationId: string,
  ): Promise<OrganizationProfileDto> {
    const org = await this.repository.findPublicOrganization(organizationId);
    if (!org) throw new NotFoundException('Organization not found');
    const [participations, commitments, funds] = await Promise.all([
      this.repository.findPublicParticipations(organizationId),
      this.repository.findContributedCommitments(organizationId),
      org.wallet ? this.repository.organizationFunds(org.wallet.id) : null,
    ]);

    const stock = new Tally(['declared', 'delivered'] as const);
    const answerHours: number[] = [];
    for (const p of participations) {
      for (const s of p.stockContributions) {
        stock.add(
          s.inventory.category,
          s.inventory.unit,
          'declared',
          s.contributedQuantity,
        );
        for (const a of s.assignments)
          if (a.ownerDecidedAt)
            answerHours.push(hoursBetween(a.createdAt, a.ownerDecidedAt));
      }
    }
    for (const c of commitments)
      if (c.status === CommitmentStatus.COMPLETED)
        stock.add(
          c.item.category,
          c.item.unit,
          'delivered',
          c.acceptedQuantity,
        );
    const completed = commitments.filter(
      (c) => c.status === CommitmentStatus.COMPLETED,
    ).length;
    const cancelled = commitments.filter(
      (c) => c.status === CommitmentStatus.CANCELLED,
    ).length;

    let held: string | null = null;
    if (org.wallet)
      held = await this.chainService.balances(org.wallet.address).then(
        (b) => b.trnsk,
        () => null,
      );

    const moments = [
      ...participations.map((p) => p.acceptedAt),
      ...commitments.map((c) => c.completedAt),
      funds?.lastDonationAt ?? null,
    ].filter((d): d is Date => d !== null);
    const last = moments.length
      ? new Date(Math.max(...moments.map((d) => d.getTime())))
      : null;

    return {
      asOf: new Date().toISOString(),
      organization: {
        ...this.organization(org),
        type: org.type,
        verifiedAt: org.reviewedAt?.toISOString() ?? null,
      },
      events: participations.map((p) => ({ ...p.event, role: p.role })),
      totals: {
        eventsLed: participations.filter(
          (p) => p.role === ParticipationRole.LEAD,
        ).length,
        eventsJoined: participations.filter(
          (p) => p.role === ParticipationRole.PARTICIPANT,
        ).length,
        missionsCompleted: completed,
        missionsCancelled: cancelled,
        cancellationRate: share(
          new Prisma.Decimal(cancelled),
          new Prisma.Decimal(completed + cancelled),
        ),
        medianHoursToAnswerProposal: median(answerHours),
      },
      stock: stock.list(),
      funds: {
        walletAddress: org.wallet?.address ?? null,
        donationsReceived: amount(funds?.received._sum.tokenAmount ?? ZERO),
        donations: funds?.received._count ?? 0,
        cashedOut: amount(funds?.cashedOut._sum.tokenAmount ?? ZERO),
        heldOnChain: held,
      },
      lastActivityAt: last?.toISOString() ?? null,
    };
  }

  // ── T3 Public activity ledger ──

  ledger(query: PublicLedgerQueryDto): Promise<PublicLedgerDto> {
    return this.publicCache.get(
      `ledger:${query.action ?? '*'}:${query.organizationId ?? '*'}:${query.eventId ?? '*'}:${query.limit}:${query.offset}`,
      () => this.buildLedger(query),
    ) as Promise<PublicLedgerDto>;
  }

  /** The records an organization and/or event filter allows (both: records of that organization in that event). */
  private async ledgerSubjects(query: PublicLedgerQueryDto): Promise<string[] | undefined> {
    const [byOrg, byEvent] = await Promise.all([
      query.organizationId ? this.repository.organizationSubjects(query.organizationId) : undefined,
      query.eventId ? this.repository.eventSubjects(query.eventId) : undefined,
    ]);
    if (byOrg && byEvent) {
      const inEvent = new Set(byEvent);
      return byOrg.filter((id) => inEvent.has(id));
    }
    return byOrg ?? byEvent;
  }

  private async buildLedger(
    query: PublicLedgerQueryDto,
  ): Promise<PublicLedgerDto> {
    const actions = query.action ? [query.action] : [...PUBLIC_LEDGER_ACTIONS];
    const [counts, { items, total }] = await Promise.all([
      this.repository.countByAction(),
      this.repository.publicEntries(actions, query, await this.ledgerSubjects(query)),
    ]);
    const ids = (action: string) =>
      items.filter((i) => i.action === action).map((i) => i.subjectId);
    const [assignments, commitments, donations] = await Promise.all([
      this.repository.assignmentsById(ids('ASSIGNMENT_ACCEPTED')),
      this.repository.commitmentsById(ids('MISSION_COMPLETED')),
      this.repository.donationsById(ids('DONATION_CONFIRMED')),
    ]);
    const byId = <T extends { id: string }>(rows: T[]) =>
      new Map(rows.map((r) => [r.id, r]));
    const assignmentOf = byId(assignments);
    const commitmentOf = byId(commitments);
    const donationOf = byId(donations);

    return {
      counts: counts.map((c) => ({
        action: c.action,
        count: c._count._all,
        public: (PUBLIC_LEDGER_ACTIONS as readonly string[]).includes(c.action),
      })),
      items: items.map((entry) => {
        const context = (() => {
          if (entry.action === 'ASSIGNMENT_ACCEPTED') {
            const a = assignmentOf.get(entry.subjectId);
            return (
              a && {
                item: a.item,
                organization: a.stockContribution.participation.organization,
                quantity: a.quantity,
                tokenAmount: null,
              }
            );
          }
          if (entry.action === 'MISSION_COMPLETED') {
            const c = commitmentOf.get(entry.subjectId);
            return (
              c && {
                item: c.item,
                organization: c.contributorOrganization,
                quantity: c.acceptedQuantity,
                tokenAmount: null,
              }
            );
          }
          const d = donationOf.get(entry.subjectId);
          return (
            d && {
              item: d.item,
              organization: d.item.fundsRecipientWallet?.organization ?? null,
              quantity: null,
              tokenAmount: d.tokenAmount,
            }
          );
        })();
        const batch = entry.anchorLeaf?.batch;
        return {
          activityId: entry.id,
          action: entry.action as PublicLedgerDto['items'][number]['action'],
          occurredAt: entry.occurredAt.toISOString(),
          event: context?.item.request.event ?? null,
          request: context
            ? { id: context.item.request.id, title: context.item.request.title }
            : null,
          itemDescription: context?.item.description ?? null,
          organization: context?.organization
            ? this.organization(context.organization)
            : null,
          quantity: context?.quantity
            ? { value: amount(context.quantity), unit: context.item.unit }
            : null,
          tokenAmount: context?.tokenAmount
            ? amount(context.tokenAmount)
            : null,
          anchor:
            batch?.status === 'SUCCEEDED' && batch.anchoredAt
              ? {
                  batchNumber: batch.number,
                  anchoredAt: batch.anchoredAt.toISOString(),
                }
              : null,
        };
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Forgets the public reports, for tests that change data within the minute. */
  clearPublicCache(): void {
    this.publicCache.clear();
  }

  private organization(org: {
    id: string;
    name: string;
    logoKey: string | null;
  }) {
    return {
      id: org.id,
      name: org.name,
      logoUrl: this.storage.mediaUrl(org.logoKey),
    };
  }
}

function sumCommitments(item: Item, status: CommitmentStatus): Prisma.Decimal {
  return item.commitments
    .filter((c) => c.status === status)
    .reduce((total, c) => total.plus(c.acceptedQuantity), ZERO);
}

// When an item first got a commitment, and first had a portion completed.
function firstTimes(item: Item): {
  commitment: Date | null;
  completion: Date | null;
} {
  const earliest = (dates: (Date | null)[]) =>
    dates.reduce<Date | null>(
      (min, d) => (d && (!min || d < min) ? d : min),
      null,
    );
  return {
    commitment: earliest(item.commitments.map((c) => c.createdAt)),
    completion: earliest(item.commitments.map((c) => c.completedAt)),
  };
}

// A participant's declared stock per category and unit: declared, allocated to proposals it accepted, delivered and left.
function stockOf(
  contributions: {
    contributedQuantity: Prisma.Decimal;
    remainingQuantity: Prisma.Decimal;
    inventory: { unit: string; category: { code: string; name: string } };
    assignments: {
      status: EventAssignmentStatus;
      quantity: Prisma.Decimal;
      commitment: {
        status: CommitmentStatus;
        acceptedQuantity: Prisma.Decimal;
      } | null;
    }[];
  }[],
) {
  const stock = new Tally(STOCK_KEYS);
  for (const s of contributions) {
    const { category, unit } = s.inventory;
    stock
      .add(category, unit, 'declared', s.contributedQuantity)
      .add(category, unit, 'left', s.remainingQuantity);
    for (const a of s.assignments) {
      // A cancelled portion gave its stock back (2026-12-14): it is no longer allocated.
      if (
        a.status === EventAssignmentStatus.OWNER_ACCEPTED &&
        a.commitment?.status !== CommitmentStatus.CANCELLED
      )
        stock.add(category, unit, 'allocated', a.quantity);
      if (a.commitment?.status === CommitmentStatus.COMPLETED)
        stock.add(category, unit, 'delivered', a.commitment.acceptedQuantity);
    }
  }
  return stock.list();
}
