import { NotificationKind } from '../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../notification/notification.schema.js';

// Notifications of organization verification (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// The reviewer's reason is free text: the applicant reads it on the application page, never in a notification.

const subjectType = 'Organization';
const params = { organizationName: text };

export const organizationNotifications = {
  // To the system admins.
  ORGANIZATION_APPLIED: notificationType('ORGANIZATION_APPLIED', { kind: NotificationKind.ACTION, subjectType, params }),
  // To the applicant.
  ORGANIZATION_APPROVED: notificationType('ORGANIZATION_APPROVED', { kind: NotificationKind.INFO, subjectType, params }),
  ORGANIZATION_REJECTED: notificationType('ORGANIZATION_REJECTED', { kind: NotificationKind.INFO, subjectType, params }),
} as const;
