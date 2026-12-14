import { z } from 'zod';
import {
  AidRequestStatus,
  EventAssignmentStatus,
  EventStatus,
  MissionStatus,
  OrganizationType,
  ParticipationRole,
} from '../../../generated/prisma/enums.js';

// Report responses (S8). Quantities and TRNSK amounts are exact decimal strings, totalled only within one
// category and unit. Times are ISO strings; durations are hours to one decimal place, null with nothing to measure.

const quantity = z.string().meta({ example: '120.5' });
const category = z.strictObject({ code: z.string(), name: z.string() });
const rows = <K extends string>(keys: readonly K[]) =>
  z.array(
    z.strictObject({
      category,
      unit: z.string(),
      ...(Object.fromEntries(keys.map((k) => [k, quantity])) as Record<
        K,
        typeof quantity
      >),
    }),
  );
const counts = <S extends string>(values: readonly S[]) =>
  z.strictObject(
    Object.fromEntries(values.map((v) => [v, z.number().int()])) as Record<
      S,
      z.ZodNumber
    >,
  );
const hours = z.number().nullable();
const share = z
  .number()
  .nullable()
  .meta({ description: 'A fraction from 0 to 1, null when nothing was asked' });
const publicCount = z
  .union([z.number().int(), z.literal('FEWER_THAN_3')])
  .meta({
    description:
      'Counts of individual members from 1 to 2 show as FEWER_THAN_3',
  });
const organization = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

const NEED_KEYS = [
  'requested',
  'committed',
  'completed',
  'stillNeeded',
] as const;
const STOCK_KEYS = ['declared', 'allocated', 'delivered', 'left'] as const;
const ASSIGNMENT_STATUSES = Object.values(EventAssignmentStatus);
const MISSION_STATUSES = Object.values(MissionStatus);

// ── R1 Event coordination ──

export const eventCoordinationReportSchema = z.strictObject({
  asOf: z.iso.datetime(),
  event: z.strictObject({
    id: z.uuid(),
    title: z.string(),
    status: z.enum(EventStatus),
    lead: organization.nullable(),
  }),
  requests: counts(Object.values(AidRequestStatus)),
  itemsStillNeeded: z.number().int(),
  needs: rows(NEED_KEYS),
  funds: z.strictObject({
    target: quantity,
    donated: quantity,
    donations: z.number().int(),
  }),
  shortages: z.array(
    z.strictObject({
      itemId: z.uuid(),
      itemDescription: z.string(),
      requestId: z.uuid(),
      requestTitle: z.string(),
      place: z.string(),
      category,
      unit: z.string(),
      stillNeeded: quantity,
      waitingSince: z.iso.datetime(),
    }),
  ),
  proposals: counts(ASSIGNMENT_STATUSES),
  missions: counts(MISSION_STATUSES),
  volunteers: z.strictObject({
    offered: z.number().int(),
    accepted: z.number().int(),
  }),
  organizations: z.array(
    z.strictObject({
      organization,
      role: z.enum(ParticipationRole),
      stock: rows(STOCK_KEYS),
    }),
  ),
  timing: z.strictObject({
    medianHoursToFirstCommitment: hours,
    medianHoursToFirstCompletion: hours,
  }),
});

// ── R2 Organization contribution ──

export const contributionReportSchema = z.strictObject({
  asOf: z.iso.datetime(),
  totals: z.strictObject({
    events: z.number().int(),
    missionsCompleted: z.number().int(),
    volunteersDeployed: z.number().int(),
    proposalsAnswered: z.number().int(),
  }),
  events: z.array(
    z.strictObject({
      event: z.strictObject({
        id: z.uuid(),
        title: z.string(),
        status: z.enum(EventStatus),
      }),
      role: z.enum(ParticipationRole),
      stock: rows(STOCK_KEYS),
      proposals: counts(ASSIGNMENT_STATUSES),
      missions: counts(MISSION_STATUSES),
      volunteersDeployed: z.number().int(),
    }),
  ),
});

// ── R3 Inventory ──

export const inventoryReportSchema = z.strictObject({
  asOf: z.iso.datetime(),
  totals: z.strictObject({
    rows: z.number().int(),
    belowAlertLevel: z.number().int(),
    places: z.number().int(),
  }),
  belowAlertLevel: z.array(
    z.strictObject({
      inventoryId: z.uuid(),
      name: z.string(),
      place: z.string(),
      unit: z.string(),
      available: quantity,
      lowStockThreshold: quantity,
    }),
  ),
  byCategory: rows(['available'] as const),
  movement: z.array(
    z.strictObject({
      inventoryId: z.uuid(),
      name: z.string(),
      category,
      unit: z.string(),
      place: z.string(),
      available: quantity,
      declaredToEvents: quantity,
      inEventContributions: quantity,
      deliveredThroughMissions: quantity,
    }),
  ),
});

// ── R4 Wallet statement ──

const STATEMENT_KINDS = [
  'DONATION_RECEIVED',
  'DONATION_GIVEN',
  'ADD_FUNDS',
  'WITHDRAWAL',
] as const;

export const walletStatementSchema = z.strictObject({
  asOf: z.iso.datetime(),
  wallet: z.strictObject({
    address: z.string(),
    network: z.string(),
    balance: z
      .strictObject({ trnsk: quantity, eth: quantity })
      .nullable()
      .meta({
        description: 'Read from Sepolia now; null when it is unreachable',
      }),
  }),
  totals: z.strictObject(
    Object.fromEntries(
      STATEMENT_KINDS.map((k) => [
        k,
        z.strictObject({ count: z.number().int(), tokenAmount: quantity }),
      ]),
    ) as Record<
      (typeof STATEMENT_KINDS)[number],
      z.ZodObject<{ count: z.ZodNumber; tokenAmount: typeof quantity }>
    >,
  ),
  entries: z.array(
    z.strictObject({
      kind: z.enum(STATEMENT_KINDS),
      id: z.uuid(),
      at: z.iso.datetime(),
      tokenAmount: quantity
        .nullable()
        .meta({ description: 'Null for an on-ramp until its TRNSK arrives' }),
      direction: z.enum(['IN', 'OUT']),
      status: z.string(),
      txHash: txHash.nullable(),
      donation: z
        .strictObject({
          itemDescription: z.string(),
          requestId: z.uuid(),
          requestTitle: z.string(),
        })
        .nullable(),
      fiat: z
        .strictObject({
          amount: quantity.nullable(),
          currency: z.string(),
          label: z.literal('PROVIDER_REPORTED_SIMULATED'),
        })
        .nullable(),
    }),
  ),
});

// ── T1 Event transparency ──

export const eventTransparencyReportSchema = z.strictObject({
  asOf: z.iso.datetime(),
  event: z.strictObject({
    id: z.uuid(),
    title: z.string(),
    status: z.enum(EventStatus),
    lead: organization.nullable(),
  }),
  money: z.strictObject({
    donated: quantity,
    donations: z.number().int(),
    fundsTarget: quantity,
    covered: share,
    toOrganizations: z.array(
      z.strictObject({ organization, donated: quantity }),
    ),
    toMembers: z.strictObject({ donated: quantity, recipients: publicCount }),
  }),
  aid: z.strictObject({
    byCategory: rows(['requested', 'delivered'] as const),
    itemsMet: z.number().int(),
    items: z.number().int(),
    missionsCompleted: z.number().int(),
    proofPhotos: z.number().int(),
    medianHoursToFirstDelivery: hours,
    memberRequests: publicCount,
    volunteers: publicCount,
  }),
  organizations: z.array(
    z.strictObject({
      organization,
      role: z.enum(ParticipationRole),
      stock: rows(['declared', 'delivered'] as const),
      proposalsAccepted: z.number().int(),
      proposalsRejected: z.number().int(),
    }),
  ),
  integrity: z.strictObject({
    publicRecords: z.number().int(),
    anchored: z.number().int(),
    latestAnchor: z
      .strictObject({
        batchNumber: z.number().int(),
        anchoredAt: z.iso.datetime(),
        chainTxHash: txHash.nullable(),
      })
      .nullable(),
  }),
});

// ── T2 Organization profile ──

export const organizationProfileSchema = z.strictObject({
  asOf: z.iso.datetime(),
  organization: organization.extend({
    type: z.enum(OrganizationType),
    verifiedAt: z.iso.datetime().nullable(),
  }),
  events: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      status: z.enum(EventStatus),
      role: z.enum(ParticipationRole),
    }),
  ),
  totals: z.strictObject({
    eventsLed: z.number().int(),
    eventsJoined: z.number().int(),
    missionsCompleted: z.number().int(),
    missionsCancelled: z.number().int(),
    cancellationRate: share,
    medianHoursToAnswerProposal: hours,
  }),
  stock: rows(['declared', 'delivered'] as const),
  funds: z.strictObject({
    walletAddress: z.string().nullable(),
    donationsReceived: quantity,
    donations: z.number().int(),
    cashedOut: quantity,
    heldOnChain: quantity
      .nullable()
      .meta({ description: 'Read from Sepolia; null when it is unreachable' }),
  }),
  lastActivityAt: z.iso.datetime().nullable(),
});

// ── T3 Public activity ledger ──

export const PUBLIC_LEDGER_ACTIONS = [
  'ASSIGNMENT_ACCEPTED',
  'MISSION_COMPLETED',
  'DONATION_CONFIRMED',
] as const;

export const publicLedgerQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.enum(PUBLIC_LEDGER_ACTIONS).optional(),
  organizationId: z
    .uuid()
    .optional()
    .meta({
      description:
        "Only this organization's records: stock it accepted, missions it completed, donations to its wallet",
    }),
  eventId: z
    .uuid()
    .optional()
    .meta({
      description:
        "Only this event's records: stock accepted for its requests, missions completed for them, donations to them",
    }),
});

export const publicLedgerSchema = z.strictObject({
  counts: z
    .array(
      z.strictObject({
        action: z.string(),
        count: z.number().int(),
        public: z.boolean(),
      }),
    )
    .meta({
      description:
        'Every kind in the whole activity log; private kinds as numbers only',
    }),
  items: z.array(
    z.strictObject({
      activityId: z.uuid(),
      action: z.enum(PUBLIC_LEDGER_ACTIONS),
      occurredAt: z.iso.datetime(),
      event: z.strictObject({ id: z.uuid(), title: z.string() }).nullable(),
      request: z.strictObject({ id: z.uuid(), title: z.string() }).nullable(),
      itemDescription: z.string().nullable(),
      organization: organization
        .nullable()
        .meta({
          description:
            'The contributor or the recipient organization; null for a member',
        }),
      quantity: z
        .strictObject({ value: quantity, unit: z.string() })
        .nullable(),
      tokenAmount: quantity.nullable(),
      anchor: z
        .strictObject({
          batchNumber: z.number().int(),
          anchoredAt: z.iso.datetime(),
        })
        .nullable(),
    }),
  ),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type EventCoordinationReportDto = z.infer<
  typeof eventCoordinationReportSchema
>;
export type ContributionReportDto = z.infer<typeof contributionReportSchema>;
export type InventoryReportDto = z.infer<typeof inventoryReportSchema>;
export type WalletStatementDto = z.infer<typeof walletStatementSchema>;
export type EventTransparencyReportDto = z.infer<
  typeof eventTransparencyReportSchema
>;
export type OrganizationProfileDto = z.infer<typeof organizationProfileSchema>;
export type PublicLedgerQueryDto = z.output<typeof publicLedgerQuerySchema>;
export type PublicLedgerDto = z.infer<typeof publicLedgerSchema>;
