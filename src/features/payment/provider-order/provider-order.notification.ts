import { NotificationKind } from '../../../generated/prisma/enums.js';
import {
  displayTextSchema as text,
  notificationType,
  tokenAmountSchema as tokenAmount,
} from '../../notification/notification.schema.js';

// Notifications of organization withdrawals (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// A personal wallet's own on-ramps and off-ramps are not notified (2026-11-30): the wallet page shows them.

const subjectType = 'Organization';

export const providerOrderNotifications = {
  // To the organization's other ORG_ADMINs and LEAD_COORDINATORs: someone moved its funds.
  ORGANIZATION_WITHDRAWAL_STARTED: notificationType(
    'ORGANIZATION_WITHDRAWAL_STARTED',
    {
      kind: NotificationKind.INFO,
      subjectType,
      params: { tokenAmount, memberName: text },
    },
  ),
  ORGANIZATION_WITHDRAWAL_PAID_OUT: notificationType(
    'ORGANIZATION_WITHDRAWAL_PAID_OUT',
    { kind: NotificationKind.INFO, subjectType, params: { tokenAmount } },
  ),
  ORGANIZATION_WITHDRAWAL_FAILED: notificationType(
    'ORGANIZATION_WITHDRAWAL_FAILED',
    { kind: NotificationKind.INFO, subjectType, params: { tokenAmount } },
  ),
} as const;
