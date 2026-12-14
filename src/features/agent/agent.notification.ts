import { z } from 'zod';
import {
  NotificationKind,
  RecommendationType,
} from '../../generated/prisma/enums.js';
import {
  displayTextSchema as text,
  notificationType,
} from '../notification/notification.schema.js';

// Notifications of the agent feature (2026-12-01). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.
// Sent only when an automated suggestion is new for its item, not each time an agent refreshes it.

/** Why a mission is stalled: no volunteer yet, an offer not answered, or accepted but not completed. */
export const missionStallStages = [
  'NO_VOLUNTEER',
  'OFFER_UNANSWERED',
  'NOT_COMPLETED',
] as const;

export const agentNotifications = {
  // To the reviewer organization's LEAD_COORDINATORs (allocation and shortages), or the system admins.
  RECOMMENDATION_READY: notificationType('RECOMMENDATION_READY', {
    kind: NotificationKind.ACTION,
    subjectType: 'AgentRecommendation',
    params: {
      recommendationType: z.enum(RecommendationType),
      eventTitle: text.nullable(),
      itemDescription: text.nullable(),
    },
  }),
  // A mission that isn't moving: to whoever can move it (the contributing organization's coordinators, the
  // volunteer who hasn't answered, or the accepted volunteers). At most once a day per mission and stage.
  MISSION_STALLED: notificationType('MISSION_STALLED', {
    kind: NotificationKind.ACTION,
    subjectType: 'Mission',
    params: {
      itemDescription: text,
      requestTitle: text,
      stage: z.enum(missionStallStages),
      hours: z.number().int().min(0),
    },
  }),
} as const;
