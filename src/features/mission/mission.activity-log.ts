import { z } from 'zod';
import {
  quantitySchema as quantity,
  reviewReasonSchema,
} from '../../common/schemas.js';

// Activity-log actions written by the mission feature (S4). Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// The actor is the account that acted; the decision is its organization's (2026-11-25).

const base = {
  actorId: z.uuid(),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const missionActivityLogActions = {
  ASSIGNMENT_PROPOSED: z.strictObject({
    ...base,
    action: z.literal('ASSIGNMENT_PROPOSED'),
    subjectType: z.literal('EventAssignment'),
    safeAfter: z.strictObject({
      stockContributionId: z.uuid(),
      itemId: z.uuid(),
      quantity,
      status: z.literal('PROPOSED'),
    }),
  }),
  ASSIGNMENT_WITHDRAWN: z.strictObject({
    ...base,
    action: z.literal('ASSIGNMENT_WITHDRAWN'),
    subjectType: z.literal('EventAssignment'),
    safeBefore: z.strictObject({ status: z.literal('PROPOSED') }),
    safeAfter: z.strictObject({ status: z.literal('CANCELLED') }),
  }),
  ASSIGNMENT_REJECTED: z.strictObject({
    ...base,
    action: z.literal('ASSIGNMENT_REJECTED'),
    subjectType: z.literal('EventAssignment'),
    safeBefore: z.strictObject({ status: z.literal('PROPOSED') }),
    safeAfter: z.strictObject({ status: z.literal('OWNER_REJECTED') }),
  }),
  // Logged with the commitment and mission it created, under one correlation id.
  ASSIGNMENT_ACCEPTED: z.strictObject({
    ...base,
    action: z.literal('ASSIGNMENT_ACCEPTED'),
    subjectType: z.literal('EventAssignment'),
    safeBefore: z.strictObject({ status: z.literal('PROPOSED') }),
    safeAfter: z.strictObject({
      status: z.literal('OWNER_ACCEPTED'),
      commitmentId: z.uuid(),
      missionId: z.uuid(),
      quantity,
    }),
  }),
  VOLUNTEER_OFFERED: z.strictObject({
    ...base,
    action: z.literal('VOLUNTEER_OFFERED'),
    subjectType: z.literal('VolunteerAssignment'),
    safeAfter: z.strictObject({
      missionId: z.uuid(),
      membershipId: z.uuid(),
      status: z.literal('OFFERED'),
    }),
  }),
  VOLUNTEER_ACCEPTED: z.strictObject({
    ...base,
    action: z.literal('VOLUNTEER_ACCEPTED'),
    subjectType: z.literal('VolunteerAssignment'),
    safeBefore: z.strictObject({ status: z.literal('OFFERED') }),
    // missionStarted: this acceptance moved the mission from CREATED to IN_PROGRESS.
    safeAfter: z.strictObject({
      status: z.literal('ACCEPTED'),
      missionStarted: z.boolean(),
    }),
  }),
  VOLUNTEER_DECLINED: z.strictObject({
    ...base,
    action: z.literal('VOLUNTEER_DECLINED'),
    subjectType: z.literal('VolunteerAssignment'),
    safeBefore: z.strictObject({ status: z.literal('OFFERED') }),
    safeAfter: z.strictObject({ status: z.literal('DECLINED') }),
  }),
  // The proof's hashes, never its file keys: enough to show later that the stored photos are unchanged.
  MISSION_COMPLETED: z.strictObject({
    ...base,
    action: z.literal('MISSION_COMPLETED'),
    subjectType: z.literal('Commitment'),
    safeBefore: z.strictObject({ status: z.literal('ACTIVE') }),
    safeAfter: z.strictObject({
      status: z.literal('COMPLETED'),
      missionId: z.uuid(),
      claimedQuantity: quantity,
      proofSha256: z.array(sha256).min(1).max(5),
      itemTargetMet: z.boolean(),
    }),
  }),
  COMMITMENT_CANCELLED: z.strictObject({
    ...base,
    action: z.literal('COMMITMENT_CANCELLED'),
    subjectType: z.literal('Commitment'),
    reason: reviewReasonSchema,
    safeBefore: z.strictObject({ status: z.literal('ACTIVE') }),
    safeAfter: z.strictObject({
      status: z.literal('CANCELLED'),
      missionId: z.uuid(),
      cancelledQuantity: quantity,
    }),
  }),
} as const;
