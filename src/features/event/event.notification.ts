import { quantitySchema as quantity } from '../../common/schemas.js';
import { NotificationKind, ParticipationRole } from '../../generated/prisma/enums.js';
import { z } from 'zod';
import { displayTextSchema as text, notificationType } from '../notification/notification.schema.js';

// Notifications of the event feature (S8): invitations, joining and stock. Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.

export const eventNotifications = {
  // To the invited organization's ORG_ADMINs and LEAD_COORDINATORs.
  EVENT_INVITATION_SENT: notificationType('EVENT_INVITATION_SENT', {
    kind: NotificationKind.ACTION,
    subjectType: 'EventParticipation',
    params: { eventTitle: text, role: z.enum(ParticipationRole) },
  }),
  // To the lead's LEAD_COORDINATORs.
  EVENT_PARTICIPANT_JOINED: notificationType('EVENT_PARTICIPANT_JOINED', { kind: NotificationKind.INFO, subjectType: 'Event', params: { eventTitle: text, organizationName: text } }),
  EVENT_PARTICIPANT_DECLINED: notificationType('EVENT_PARTICIPANT_DECLINED', { kind: NotificationKind.INFO, subjectType: 'Event', params: { eventTitle: text, organizationName: text } }),
  EVENT_STOCK_CONTRIBUTED: notificationType('EVENT_STOCK_CONTRIBUTED', {
    kind: NotificationKind.INFO,
    subjectType: 'Event',
    params: { eventTitle: text, organizationName: text, stockName: text, quantity, unit: text },
  }),
  // To the system admins: an event without a lead needs another invitation.
  LEAD_INVITATION_DECLINED: notificationType('LEAD_INVITATION_DECLINED', { kind: NotificationKind.ACTION, subjectType: 'Event', params: { eventTitle: text, organizationName: text } }),
  EVENT_ACTIVATED: notificationType('EVENT_ACTIVATED', { kind: NotificationKind.INFO, subjectType: 'Event', params: { eventTitle: text, organizationName: text } }),
} as const;
