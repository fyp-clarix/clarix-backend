import { z } from 'zod';
import { quantitySchema as quantity } from '../../common/schemas.js';
import { NotificationKind } from '../../generated/prisma/enums.js';
import {
  displayTextSchema as text,
  notificationType,
} from '../notification/notification.schema.js';

// Notifications of the mission feature (S8): proposals, missions and volunteers. Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// Never a cancellation's reason: it is free text, shown only on the mission page.

const portion = {
  itemDescription: text,
  requestTitle: text,
  quantity,
  unit: text,
};
// The event a proposal is in, so its notice opens that event's Allocation tab (2026-12-14). Optional: older rows lack it.
const inEvent = { eventId: z.uuid().optional() };

export const missionNotifications = {
  // To the stock owner's coordinators.
  ASSIGNMENT_PROPOSED: notificationType('ASSIGNMENT_PROPOSED', {
    kind: NotificationKind.ACTION,
    subjectType: 'EventAssignment',
    params: { ...portion, ...inEvent, eventTitle: text, stockName: text },
  }),
  ASSIGNMENT_WITHDRAWN: notificationType('ASSIGNMENT_WITHDRAWN', {
    kind: NotificationKind.INFO,
    subjectType: 'EventAssignment',
    params: { ...portion, ...inEvent, stockName: text },
  }),
  // To the requester and the lead's LEAD_COORDINATORs.
  ASSIGNMENT_ACCEPTED: notificationType('ASSIGNMENT_ACCEPTED', {
    kind: NotificationKind.INFO,
    subjectType: 'Mission',
    params: { ...portion, organizationName: text },
  }),
  // To the lead's LEAD_COORDINATORs: the item still needs someone's stock.
  ASSIGNMENT_REJECTED: notificationType('ASSIGNMENT_REJECTED', {
    kind: NotificationKind.ACTION,
    subjectType: 'EventAssignment',
    params: { ...portion, ...inEvent, organizationName: text },
  }),
  // To the volunteer.
  VOLUNTEER_OFFERED: notificationType('VOLUNTEER_OFFERED', {
    kind: NotificationKind.ACTION,
    subjectType: 'Mission',
    params: { ...portion, organizationName: text },
  }),
  // To the contributing organization's coordinators; a decline means offering it to someone else.
  VOLUNTEER_ACCEPTED: notificationType('VOLUNTEER_ACCEPTED', {
    kind: NotificationKind.INFO,
    subjectType: 'Mission',
    params: { itemDescription: text, volunteerName: text },
  }),
  VOLUNTEER_DECLINED: notificationType('VOLUNTEER_DECLINED', {
    kind: NotificationKind.ACTION,
    subjectType: 'Mission',
    params: { itemDescription: text, volunteerName: text },
  }),
  // To the requester, the lead's LEAD_COORDINATORs, the contributing organization's coordinators and its other volunteers.
  MISSION_COMPLETED: notificationType('MISSION_COMPLETED', {
    kind: NotificationKind.INFO,
    subjectType: 'Mission',
    params: {
      ...portion,
      organizationName: text,
      photoCount: z.number().int().min(1).max(5),
    },
  }),
  // To the requester, the contributing organization's coordinators and the mission's volunteers.
  MISSION_CANCELLED: notificationType('MISSION_CANCELLED', {
    kind: NotificationKind.INFO,
    subjectType: 'Mission',
    params: { ...portion, organizationName: text },
  }),
  // To the lead's LEAD_COORDINATORs: the cancelled quantity is needed again.
  ALLOCATION_REOPENED: notificationType('ALLOCATION_REOPENED', {
    kind: NotificationKind.ACTION,
    subjectType: 'AidRequest',
    params: portion,
  }),
} as const;
