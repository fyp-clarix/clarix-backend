import { positiveQuantitySchema } from '../../common/schemas.js';
import { NotificationKind } from '../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../notification/notification.schema.js';

// Notifications of the donation feature (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// Never the donor: the recipient learns the amount only.

export const donationNotifications = {
  // To the member who asked, or the requesting organization's ORG_ADMINs, LEAD_COORDINATORs and COORDINATORs.
  DONATION_RECEIVED: notificationType('DONATION_RECEIVED', {
    kind: NotificationKind.INFO,
    subjectType: 'AidRequest',
    params: { requestTitle: text, itemDescription: text, tokenAmount: positiveQuantitySchema },
  }),
} as const;
