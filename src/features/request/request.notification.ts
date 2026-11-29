import { NotificationKind } from '../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../notification/notification.schema.js';
import type { z } from 'zod';
import type { recipientSchema } from '../notification/notification.schema.js';

// Notifications about a request's progress (S8), emitted by whichever action met the target (a donation or a
// completed mission). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.

export const requestNotifications = {
  // To the requester, and the lead organization's LEAD_COORDINATORs.
  ITEM_TARGET_MET: notificationType('ITEM_TARGET_MET', {
    kind: NotificationKind.INFO,
    subjectType: 'AidRequest',
    params: { requestTitle: text, itemDescription: text },
  }),
  REQUEST_TARGET_MET: notificationType('REQUEST_TARGET_MET', {
    kind: NotificationKind.INFO,
    subjectType: 'AidRequest',
    params: { requestTitle: text },
  }),
} as const;

type Recipient = z.infer<typeof recipientSchema>;

/** Who hears about a request's own progress: the member who asked, or the requesting organization's coordinators and admins. */
export function requesterRecipient(request: { submittedById: string; requestingOrganizationId: string | null }): Recipient {
  return request.requestingOrganizationId
    ? { organizationId: request.requestingOrganizationId, roles: ['ORG_ADMIN', 'LEAD_COORDINATOR', 'COORDINATOR'] }
    : { accountId: request.submittedById };
}

/** The lead organization's LEAD_COORDINATORs, who run the event's allocation. */
export function leadRecipient(leadOrganizationId: string): Recipient {
  return { organizationId: leadOrganizationId, roles: ['LEAD_COORDINATOR'] };
}

/** An item's description cut to what a notification shows. */
export function shortText(value: string): string {
  return value.length <= 200 ? value : `${value.slice(0, 199)}…`;
}
