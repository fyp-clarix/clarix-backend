import { z } from 'zod';
import { MembershipRole, NotificationKind } from '../../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../../notification/notification.schema.js';

// Notifications of organization membership (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.

const subjectType = 'Organization';

export const membershipNotifications = {
  // To the member.
  MEMBERSHIP_ADDED: notificationType('MEMBERSHIP_ADDED', { kind: NotificationKind.INFO, subjectType, params: { organizationName: text, role: z.enum(MembershipRole) } }),
  MEMBERSHIP_ROLE_CHANGED: notificationType('MEMBERSHIP_ROLE_CHANGED', { kind: NotificationKind.INFO, subjectType, params: { organizationName: text, role: z.enum(MembershipRole) } }),
  MEMBERSHIP_DEACTIVATED: notificationType('MEMBERSHIP_DEACTIVATED', { kind: NotificationKind.INFO, subjectType, params: { organizationName: text } }),
  VOLUNTEER_STATUS_CHANGED: notificationType('VOLUNTEER_STATUS_CHANGED', { kind: NotificationKind.INFO, subjectType, params: { organizationName: text, volunteerEnabled: z.boolean() } }),
  // To the organization's other ORG_ADMINs. role is the new role, or null for a deactivation or volunteer change.
  MEMBERSHIP_CHANGED: notificationType('MEMBERSHIP_CHANGED', {
    kind: NotificationKind.INFO,
    subjectType,
    params: {
      memberName: text,
      change: z.enum(['ADDED', 'ROLE_CHANGED', 'DEACTIVATED', 'VOLUNTEER_CHANGED']),
      role: z.enum(MembershipRole).nullable(),
      volunteerEnabled: z.boolean().nullable(),
    },
  }),
} as const;
