import { z } from 'zod';
import type { NotificationKind } from '../../generated/prisma/enums.js';
import { donationNotifications as donation } from '../donation/donation.notification.js';
import { requestNotifications as request } from '../request/request.notification.js';

// Each feature defines its notifications in a <feature>.notification.ts file. This is the registry of every type:
// add new ones here, or NotificationService refuses them.
const registry = {
  ...donation,
  ...request,
};

export const notifySpecSchema = z.discriminatedUnion('type', [
  donation.DONATION_RECEIVED.schema,

  request.ITEM_TARGET_MET.schema,
  request.REQUEST_TARGET_MET.schema,
]);

export type NotificationType = keyof typeof registry;
export const notificationKinds = Object.fromEntries(
  Object.entries(registry).map(([type, { kind }]) => [type, kind]),
) as Record<NotificationType, NotificationKind>;

export type NotifySpec = z.infer<typeof notifySpecSchema>;
