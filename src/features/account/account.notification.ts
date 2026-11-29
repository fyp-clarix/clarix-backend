import { NotificationKind } from '../../generated/prisma/enums.js';
import { notificationType } from '../notification/notification.schema.js';

// Notifications about an account (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// A suspension isn't notified: a suspended account can't sign in to read it.

export const accountNotifications = {
  ACCOUNT_REACTIVATED: notificationType('ACCOUNT_REACTIVATED', { kind: NotificationKind.INFO, subjectType: 'Account', params: {} }),
} as const;
