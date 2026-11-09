import { z } from 'zod';
import { MembershipRole } from '../../../generated/prisma/enums.js';

// Activity-log actions written by the membership feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
export const membershipActivityLogActions = {
  // Also written by approval for the applicant's ORG_ADMIN membership, with the approval's correlationId.
  MEMBERSHIP_ADDED: z.strictObject({
    action: z.literal('MEMBERSHIP_ADDED'),
    actorId: z.uuid(),
    subjectType: z.literal('OrganizationMembership'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({
      organizationId: z.uuid(),
      accountId: z.uuid(),
      role: z.enum(MembershipRole),
      status: z.literal('ACTIVE'),
    }),
  }),
  MEMBERSHIP_ROLE_CHANGED: z
    .strictObject({
      action: z.literal('MEMBERSHIP_ROLE_CHANGED'),
      actorId: z.uuid(),
      subjectType: z.literal('OrganizationMembership'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ role: z.enum(MembershipRole) }),
      safeAfter: z.strictObject({ role: z.enum(MembershipRole) }),
    })
    .refine((input) => input.safeBefore.role !== input.safeAfter.role, {
      message: 'A role change must change the role',
      path: ['safeAfter', 'role'],
    }),
  MEMBERSHIP_DEACTIVATED: z.strictObject({
    action: z.literal('MEMBERSHIP_DEACTIVATED'),
    actorId: z.uuid(),
    subjectType: z.literal('OrganizationMembership'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeBefore: z.strictObject({ status: z.literal('ACTIVE') }),
    safeAfter: z.strictObject({ status: z.literal('INACTIVE') }),
  }),
  MEMBERSHIP_VOLUNTEER_CHANGED: z
    .strictObject({
      action: z.literal('MEMBERSHIP_VOLUNTEER_CHANGED'),
      actorId: z.uuid(),
      subjectType: z.literal('OrganizationMembership'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ volunteerEnabled: z.boolean() }),
      safeAfter: z.strictObject({ volunteerEnabled: z.boolean() }),
    })
    .refine((input) => input.safeBefore.volunteerEnabled !== input.safeAfter.volunteerEnabled, {
      message: 'A volunteer change must change volunteerEnabled',
      path: ['safeAfter', 'volunteerEnabled'],
    }),
} as const;
