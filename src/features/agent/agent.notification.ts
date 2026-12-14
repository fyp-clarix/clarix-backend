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

/** Why the delivery evidence review (evidence-v1, 2026-12-14) flagged a completed mission's proof. */
export const evidenceFlagReasons = [
  'REUSED_PHOTO',
  'TOO_FAST',
  'SMALL_PHOTOS',
  'REPEATED_PHOTO',
  // From an AI reading of the photos (evidence-v2): they don't show the item, aren't a delivery photo, can't show
  // the quantity claimed (off for now in the agents), or it wasn't sure.
  'PHOTO_MISMATCH',
  'NOT_A_PHOTO',
  'QUANTITY_MISMATCH',
  'PHOTO_DOUBT',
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
  // The delivery evidence review flagged a completed mission's proof (2026-12-14): to the requester (the member, or
  // the requesting organization's coordinators and admins) and the event lead's LEAD_COORDINATORs, with the reasons.
  // Only a flag: the mission stays completed until a person decides otherwise.
  DELIVERY_EVIDENCE_FLAGGED: notificationType('DELIVERY_EVIDENCE_FLAGGED', {
    kind: NotificationKind.ACTION,
    subjectType: 'Mission',
    params: {
      itemDescription: text,
      requestTitle: text,
      organizationName: text,
      reasons: z.array(z.enum(evidenceFlagReasons)).min(1),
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
