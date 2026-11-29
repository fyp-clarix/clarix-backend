import { z } from 'zod';
import { NotificationKind } from '../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../notification/notification.schema.js';

// Notifications of the request feature (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// Targets met are emitted by whichever action met them: a confirmed donation or a completed mission.

const subjectType = 'AidRequest';

export const requestNotifications = {
  // To the requester, and the lead's LEAD_COORDINATORs.
  ITEM_TARGET_MET: notificationType('ITEM_TARGET_MET', { kind: NotificationKind.INFO, subjectType, params: { requestTitle: text, itemDescription: text } }),
  REQUEST_TARGET_MET: notificationType('REQUEST_TARGET_MET', { kind: NotificationKind.INFO, subjectType, params: { requestTitle: text } }),
  // To the lead's LEAD_COORDINATORs: something new or changed to allocate.
  REQUEST_SUBMITTED: notificationType('REQUEST_SUBMITTED', {
    kind: NotificationKind.ACTION,
    subjectType,
    params: { requestTitle: text, eventTitle: text, itemCount: z.number().int().min(1) },
  }),
  REQUEST_ITEM_ADDED: notificationType('REQUEST_ITEM_ADDED', { kind: NotificationKind.ACTION, subjectType, params: { requestTitle: text, itemDescription: text } }),
  REQUEST_ITEM_CHANGED: notificationType('REQUEST_ITEM_CHANGED', { kind: NotificationKind.ACTION, subjectType, params: { requestTitle: text, itemDescription: text } }),
} as const;
