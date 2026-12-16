import { z } from 'zod';
import { positiveQuantitySchema } from '../../../common/schemas.js';
import {
  DecisionOutcome,
  ExecutionStatus,
  RecommendationSource,
  RecommendationStatus,
  RecommendationType,
} from '../../../generated/prisma/enums.js';
import { evidenceFlagReasons } from '../agent.notification.js';

// What an agent proposes, by recommendation type (2026-12-01). PRIORITY and DUPLICATION_ALERT carry no action:
// approving one only records that a person reviewed it.
export const resourceMatchActionSchema = z.strictObject({
  portions: z
    .array(
      z.strictObject({
        stockContributionId: z.uuid(),
        itemId: z.uuid(),
        quantity: positiveQuantitySchema,
      }),
    )
    .min(1)
    .max(50),
});
export const volunteerMatchActionSchema = z.strictObject({
  missionId: z.uuid(),
  membershipIds: z.array(z.uuid()).min(1).max(10),
});
export const noActionSchema = z.strictObject({}).passthrough();
/** SUSPICIOUS_EVIDENCE: a completed mission whose proof looks wrong. Its requester and the lead are told why. */
export const evidenceFlagActionSchema = z.strictObject({
  kind: z.literal('SUSPICIOUS_EVIDENCE'),
  missionId: z.uuid(),
  requestId: z.uuid(),
  reasons: z.array(z.enum(evidenceFlagReasons)).min(1).max(evidenceFlagReasons.length),
  // What the model saw, when it looked at the photos: shown on the flag, labelled as an AI reading.
  photoReview: z
    .strictObject({
      confidence: z.number().min(0).max(1),
      notes: z.array(z.string().min(1).max(200)).max(3),
    })
    .optional(),
});
/** REVIEW_FLAG: what to look at. Approving only acknowledges; nothing it names is changed. */
export const reviewFlagActionSchema = z.union([
  evidenceFlagActionSchema,
  z.object({ kind: z.enum(['DUPLICATE', 'SUSPICIOUS_APPEAL']) }).passthrough(),
]);

const json = z.record(z.string(), z.unknown());

/** An agent's recommendation as the agents service sends it; the backend sets status and source. */
export const createRecommendationSchema = z.strictObject({
  type: z.enum(RecommendationType),
  eventId: z.uuid().nullish(),
  itemId: z.uuid().nullish(),
  reviewerOrganizationId: z
    .uuid()
    .nullish()
    .meta({
      description: 'Whose role holders review it; none means the system admin',
    }),
  ruleVersion: z.string().min(1).max(50),
  safeInputSnapshot: json,
  proposedAction: json,
  scoreBreakdown: json.nullish(),
  explanation: z.string().min(1).max(4000),
  inputHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullish(),
  subjectKey: z
    .string()
    .min(1)
    .max(200)
    .nullish()
    .meta({
      description:
        'What it is about when not one item; a newer one replaces the pending one with the same key',
    }),
});

/** A background agent's recommendation: it may ask for no notification (a refresh the reviewer is already watching). */
export const createAutomatedRecommendationSchema =
  createRecommendationSchema.extend({
    announce: z
      .boolean()
      .default(true)
      .meta({
        description: 'false: record it without the RECOMMENDATION_READY notice',
      }),
  });

/** Compute matches now for the caller's organization's active events, or for one of them. */
export const refreshRecommendationsSchema = z.strictObject({
  eventId: z.uuid().optional(),
});

export const createUrgencySchema = z.strictObject({
  requestId: z.uuid(),
  ruleVersion: z.string().min(1).max(50),
  score: z.number().min(0).max(100),
  scoreBreakdown: json,
  safeInputSnapshot: json,
  explanation: z.string().min(1).max(4000),
});

export const decideRecommendationSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
});

export const listRecommendationsQuerySchema = z.strictObject({
  status: z.enum(RecommendationStatus).optional(),
  eventId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const recommendationSchema = z.strictObject({
  id: z.uuid(),
  type: z.enum(RecommendationType),
  status: z.enum(RecommendationStatus),
  source: z.enum(RecommendationSource),
  eventId: z.uuid().nullable(),
  itemId: z.uuid().nullable(),
  reviewerOrganizationId: z.uuid().nullable(),
  ruleVersion: z.string(),
  proposedAction: json,
  scoreBreakdown: json.nullable(),
  safeInputSnapshot: json,
  explanation: z.string(),
  staleReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** What the suggestion is about, by name (any may be null: an appeal flag has no event or item). */
  subject: z.strictObject({
    eventTitle: z.string().nullable(),
    itemDescription: z.string().nullable(),
    requestTitle: z.string().nullable(),
  }),
  decision: z
    .strictObject({
      outcome: z.enum(DecisionOutcome),
      reason: z.string(),
      reviewerId: z.uuid(),
      decidedAt: z.iso.datetime(),
      execution: z
        .strictObject({
          status: z.enum(ExecutionStatus),
          outcomeRef: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
});

export const listRecommendationsResponseSchema = z.strictObject({
  items: z.array(recommendationSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export const urgencyResponseSchema = z.strictObject({ id: z.uuid() });

export type CreateRecommendationDto = z.output<
  typeof createRecommendationSchema
>;
export type CreateAutomatedRecommendationDto = z.output<
  typeof createAutomatedRecommendationSchema
>;
export type RefreshRecommendationsDto = z.output<
  typeof refreshRecommendationsSchema
>;
export type CreateUrgencyDto = z.output<typeof createUrgencySchema>;
export type DecideRecommendationDto = z.output<
  typeof decideRecommendationSchema
>;
export type ListRecommendationsQueryDto = z.output<
  typeof listRecommendationsQuerySchema
>;
export type RecommendationDto = z.infer<typeof recommendationSchema>;
export type ListRecommendationsResponseDto = z.infer<
  typeof listRecommendationsResponseSchema
>;

export const urgencyEntrySchema = z.strictObject({
  requestId: z.uuid(),
  requestTitle: z.string(),
  requestStatus: z.string(),
  score: z
    .number()
    .meta({
      description:
        "The score in use: the override if a person set one, else the agent's",
    }),
  agentScore: z.number(),
  overrideScore: z.number().nullable(),
  overrideReason: z.string().nullable(),
  ruleVersion: z.string(),
  breakdown: json,
  explanation: z.string(),
  assessedAt: z.iso.datetime(),
});
export const urgencyListSchema = z.strictObject({
  items: z.array(urgencyEntrySchema).meta({ description: 'Most urgent first' }),
});
export type UrgencyListDto = z.infer<typeof urgencyListSchema>;

export const createReminderSchema = z.strictObject({
  missionId: z.uuid(),
  stage: z.enum(['NO_VOLUNTEER', 'OFFER_UNANSWERED', 'NOT_COMPLETED']),
  hours: z.number().int().min(0),
});
export type CreateReminderDto = z.output<typeof createReminderSchema>;

export const createBriefingSchema = z.strictObject({
  eventId: z.uuid(),
  ruleVersion: z.string().min(1).max(50),
  facts: json,
  factsHash: z.string().regex(/^[0-9a-f]{64}$/),
  summary: z.string().min(1).max(4000),
  writtenBy: z.enum(['MODEL', 'TEMPLATE']),
});
export type CreateBriefingDto = z.output<typeof createBriefingSchema>;

export const briefingSchema = z.strictObject({
  eventId: z.uuid(),
  summary: z.string(),
  facts: json.meta({
    description:
      'The figures the summary was written from; show them beside it',
  }),
  writtenBy: z
    .enum(['MODEL', 'TEMPLATE'])
    .meta({
      description:
        'MODEL: written by the language model from the facts; TEMPLATE: the fallback',
    }),
  ruleVersion: z.string(),
  createdAt: z.iso.datetime(),
});
export type BriefingDto = z.infer<typeof briefingSchema>;

export const overrideUrgencySchema = z.strictObject({
  score: z.number().min(0).max(100),
  reason: z.string().trim().min(1).max(1000),
});
export type OverrideUrgencyDto = z.output<typeof overrideUrgencySchema>;
