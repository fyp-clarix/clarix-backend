import { z } from 'zod';
import { NotificationKind } from '../../generated/prisma/enums.js';
import { notificationType } from '../notification/notification.schema.js';

// Notifications of the platform's own health (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// No activity-log entry: each alert's sourceKey is the check and the day, so a problem is raised at most daily.

export const healthChecks = ['ANCHORING_STALLED', 'GAS_WALLET_LOW', 'AUDIT_SIGNER_LOW', 'TRANSAK_REFUSING'] as const;

export const systemHealthNotifications = {
  // To the system admins. subjectId is a fixed id per check, so the page can group repeats.
  SYSTEM_HEALTH_ALERT: notificationType('SYSTEM_HEALTH_ALERT', {
    kind: NotificationKind.ACTION,
    subjectType: 'SystemHealth',
    params: { check: z.enum(healthChecks), detail: z.string().min(1).max(200) },
  }),
} as const;
