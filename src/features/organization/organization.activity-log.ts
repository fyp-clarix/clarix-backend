import { z } from 'zod';
import { OrganizationType } from '../../generated/prisma/enums.js';
import { reviewReasonSchema } from '../../common/schemas.js';

// Activity-log actions written by the organization feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.

export const organizationActivityLogActions = {
  // Organization payloads never include the private verification evidence reference.
  ORGANIZATION_APPLIED: z.strictObject({
    action: z.literal('ORGANIZATION_APPLIED'),
    actorId: z.uuid(),
    subjectType: z.literal('Organization'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({
      type: z.enum(OrganizationType),
      verificationStatus: z.literal('PENDING'),
    }),
  }),
  ORGANIZATION_APPROVED: z.strictObject({
    action: z.literal('ORGANIZATION_APPROVED'),
    actorId: z.uuid(),
    subjectType: z.literal('Organization'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    reason: reviewReasonSchema,
    safeBefore: z.strictObject({ verificationStatus: z.literal('PENDING') }),
    safeAfter: z.strictObject({ verificationStatus: z.literal('VERIFIED') }),
  }),
  ORGANIZATION_REJECTED: z.strictObject({
    action: z.literal('ORGANIZATION_REJECTED'),
    actorId: z.uuid(),
    subjectType: z.literal('Organization'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    reason: reviewReasonSchema,
    safeBefore: z.strictObject({ verificationStatus: z.literal('PENDING') }),
    safeAfter: z.strictObject({ verificationStatus: z.literal('REJECTED') }),
  }),
  // A new picture's SHA-256, or null once removed; never its URL or key.
  ORGANIZATION_LOGO_CHANGED: z.strictObject({
    action: z.literal('ORGANIZATION_LOGO_CHANGED'),
    actorId: z.uuid(),
    subjectType: z.literal('Organization'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  }),
} as const;
