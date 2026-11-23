import { z } from 'zod';
import { ParticipationRole } from '../../generated/prisma/enums.js';
import { quantitySchema as quantity } from '../../common/schemas.js';

// Activity-log actions written by the event feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// Payloads hold ids, roles and statuses only; event titles and descriptions stay out of the log.

const base = {
  actorId: z.uuid(),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};

export const eventActivityLogActions = {
  EVENT_CREATED: z.strictObject({
    ...base,
    action: z.literal('EVENT_CREATED'),
    subjectType: z.literal('Event'),
    safeAfter: z.strictObject({ status: z.literal('AWAITING_LEAD') }),
  }),
  // The first valid lead acceptance; logged with the acceptance under one correlation id.
  EVENT_ACTIVATED: z.strictObject({
    ...base,
    action: z.literal('EVENT_ACTIVATED'),
    subjectType: z.literal('Event'),
    safeBefore: z.strictObject({ status: z.literal('AWAITING_LEAD') }),
    safeAfter: z.strictObject({
      status: z.literal('ACTIVE'),
      leadOrganizationId: z.uuid(),
      leadAccountId: z.uuid(),
    }),
  }),
  // By the system admin for the lead, or by the named lead for a participant.
  EVENT_INVITATION_SENT: z.strictObject({
    ...base,
    action: z.literal('EVENT_INVITATION_SENT'),
    subjectType: z.literal('EventParticipation'),
    safeAfter: z.strictObject({
      eventId: z.uuid(),
      organizationId: z.uuid(),
      role: z.enum(ParticipationRole),
      status: z.literal('PENDING'),
    }),
  }),
  EVENT_INVITATION_ACCEPTED: z.strictObject({
    ...base,
    action: z.literal('EVENT_INVITATION_ACCEPTED'),
    subjectType: z.literal('EventParticipation'),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({ status: z.literal('ACTIVE'), role: z.enum(ParticipationRole) }),
  }),
  EVENT_INVITATION_DECLINED: z.strictObject({
    ...base,
    action: z.literal('EVENT_INVITATION_DECLINED'),
    subjectType: z.literal('EventParticipation'),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({ status: z.literal('DECLINED'), role: z.enum(ParticipationRole) }),
  }),
  // One per declared row; the matching INVENTORY_UPDATED shares its correlation id.
  EVENT_STOCK_CONTRIBUTED: z.strictObject({
    ...base,
    action: z.literal('EVENT_STOCK_CONTRIBUTED'),
    subjectType: z.literal('EventStockContribution'),
    safeAfter: z.strictObject({
      participationId: z.uuid(),
      inventoryId: z.uuid(),
      contributedQuantity: quantity,
    }),
  }),
  // The system admin features or unfeatures the event on the home page hero.
  EVENT_FEATURE_CHANGED: z.strictObject({
    ...base,
    action: z.literal('EVENT_FEATURE_CHANGED'),
    subjectType: z.literal('Event'),
    safeAfter: z.strictObject({ featured: z.boolean() }),
  }),
  // A new picture's SHA-256, or null once removed; never its URL or key.
  EVENT_COVER_CHANGED: z.strictObject({
    action: z.literal('EVENT_COVER_CHANGED'),
    actorId: z.uuid(),
    subjectType: z.literal('Event'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  }),
} as const;
