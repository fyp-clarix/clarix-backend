import { z } from 'zod';
import { MembershipRole, OrganizationType, PlatformRole } from '../../generated/prisma/enums.js';

// Review reasons are required and go in the ActivityLog.reason column, not the payloads.
const reviewReason = z.string().trim().min(1).max(1000);
// Decimal(14,3) as a string, so JSON keeps the exact quantity.
const quantity = z.string().regex(/^\d{1,11}(\.\d{1,3})?$/);

// Add each new action with its subject and an explicit allowlist of safe fields.
export const activityLogActions = {
  ACCOUNT_REGISTERED: z
    .strictObject({
      action: z.literal('ACCOUNT_REGISTERED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeAfter: z.strictObject({
        platformRole: z.enum(PlatformRole),
        status: z.literal('ACTIVE'),
      }),
    })
    .refine((input) => input.actorId === input.subjectId, {
      message:
        'Registration must identify the newly registered account as actor',
      path: ['actorId'],
    }),
  ACCOUNT_SUSPENDED: z
    .strictObject({
      action: z.literal('ACCOUNT_SUSPENDED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ status: z.literal('ACTIVE') }),
      safeAfter: z.strictObject({ status: z.literal('SUSPENDED') }),
    })
    .refine((input) => input.actorId !== input.subjectId, {
      message: 'An administrator cannot suspend their own account',
      path: ['actorId'],
    }),
  ACCOUNT_REACTIVATED: z
    .strictObject({
      action: z.literal('ACCOUNT_REACTIVATED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ status: z.literal('SUSPENDED') }),
      safeAfter: z.strictObject({ status: z.literal('ACTIVE') }),
    })
    .refine((input) => input.actorId !== input.subjectId, {
      message: 'An administrator cannot reactivate their own account',
      path: ['actorId'],
    }),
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
    reason: reviewReason,
    safeBefore: z.strictObject({ verificationStatus: z.literal('PENDING') }),
    safeAfter: z.strictObject({ verificationStatus: z.literal('VERIFIED') }),
  }),
  ORGANIZATION_REJECTED: z.strictObject({
    action: z.literal('ORGANIZATION_REJECTED'),
    actorId: z.uuid(),
    subjectType: z.literal('Organization'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    reason: reviewReason,
    safeBefore: z.strictObject({ verificationStatus: z.literal('PENDING') }),
    safeAfter: z.strictObject({ verificationStatus: z.literal('REJECTED') }),
  }),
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
  INVENTORY_CREATED: z.strictObject({
    action: z.literal('INVENTORY_CREATED'),
    actorId: z.uuid(),
    subjectType: z.literal('OrganizationInventory'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({
      organizationId: z.uuid(),
      categoryId: z.uuid(),
      locationId: z.uuid(),
      unit: z.string().min(1).max(30),
      availableQuantity: quantity,
    }),
  }),
  INVENTORY_UPDATED: z
    .strictObject({
      action: z.literal('INVENTORY_UPDATED'),
      actorId: z.uuid(),
      subjectType: z.literal('OrganizationInventory'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ availableQuantity: quantity }),
      safeAfter: z.strictObject({ availableQuantity: quantity }),
    })
    .refine((input) => input.safeBefore.availableQuantity !== input.safeAfter.availableQuantity, {
      message: 'An inventory update must change the quantity',
      path: ['safeAfter', 'availableQuantity'],
    }),
} as const;

export const recordActivityLogSchema = z.discriminatedUnion('action', [
  activityLogActions.ACCOUNT_REGISTERED,
  activityLogActions.ACCOUNT_SUSPENDED,
  activityLogActions.ACCOUNT_REACTIVATED,
  activityLogActions.ORGANIZATION_APPLIED,
  activityLogActions.ORGANIZATION_APPROVED,
  activityLogActions.ORGANIZATION_REJECTED,
  activityLogActions.MEMBERSHIP_ADDED,
  activityLogActions.MEMBERSHIP_ROLE_CHANGED,
  activityLogActions.MEMBERSHIP_DEACTIVATED,
  activityLogActions.MEMBERSHIP_VOLUNTEER_CHANGED,
  activityLogActions.INVENTORY_CREATED,
  activityLogActions.INVENTORY_UPDATED,
]);

export const activityLogPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

export type RecordActivityLogInput = z.infer<typeof recordActivityLogSchema>;
export type ActivityLogPageInput = z.input<typeof activityLogPageSchema>;
export type ActivityLogPage = z.output<typeof activityLogPageSchema>;
