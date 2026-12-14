import { z } from 'zod';
import type { NotificationKind } from '../../generated/prisma/enums.js';
import { accountNotifications as account } from '../account/account.notification.js';
import { donationNotifications as donation } from '../donation/donation.notification.js';
import { eventNotifications as event } from '../event/event.notification.js';
import { missionNotifications as mission } from '../mission/mission.notification.js';
import { inventoryNotifications as inventory } from '../organization/inventory/inventory.notification.js';
import { membershipNotifications as membership } from '../organization/membership/membership.notification.js';
import { organizationNotifications as org } from '../organization/organization.notification.js';
import { providerOrderNotifications as providerOrder } from '../payment/provider-order/provider-order.notification.js';
import { requestNotifications as request } from '../request/request.notification.js';
import { systemHealthNotifications as health } from '../system-health/system-health.notification.js';
import { agentNotifications as agent } from '../agent/agent.notification.js';

// Each feature defines its notifications in a <feature>.notification.ts file. This is the registry of every type:
// add new ones here, or NotificationService refuses them.
const registry = {
  ...account,
  ...org,
  ...membership,
  ...inventory,
  ...event,
  ...request,
  ...mission,
  ...donation,
  ...providerOrder,
  ...health,
  ...agent,
};

export const notifySpecSchema = z.discriminatedUnion('type', [
  account.ACCOUNT_REACTIVATED.schema,

  org.ORGANIZATION_APPLIED.schema,
  org.ORGANIZATION_APPROVED.schema,
  org.ORGANIZATION_REJECTED.schema,

  membership.MEMBERSHIP_ADDED.schema,
  membership.MEMBERSHIP_ROLE_CHANGED.schema,
  membership.MEMBERSHIP_DEACTIVATED.schema,
  membership.VOLUNTEER_STATUS_CHANGED.schema,
  membership.MEMBERSHIP_CHANGED.schema,

  inventory.LOW_STOCK.schema,

  event.EVENT_INVITATION_SENT.schema,
  event.EVENT_PARTICIPANT_JOINED.schema,
  event.EVENT_PARTICIPANT_DECLINED.schema,
  event.EVENT_STOCK_CONTRIBUTED.schema,
  event.LEAD_INVITATION_DECLINED.schema,
  event.EVENT_ACTIVATED.schema,

  request.ITEM_TARGET_MET.schema,
  request.REQUEST_TARGET_MET.schema,
  request.REQUEST_SUBMITTED.schema,
  request.REQUEST_ITEM_ADDED.schema,
  request.REQUEST_ITEM_CHANGED.schema,

  mission.ASSIGNMENT_PROPOSED.schema,
  mission.ASSIGNMENT_WITHDRAWN.schema,
  mission.ASSIGNMENT_ACCEPTED.schema,
  mission.ASSIGNMENT_REJECTED.schema,
  mission.VOLUNTEER_OFFERED.schema,
  mission.VOLUNTEER_ACCEPTED.schema,
  mission.VOLUNTEER_DECLINED.schema,
  mission.MISSION_COMPLETED.schema,
  mission.MISSION_CANCELLED.schema,
  mission.ALLOCATION_REOPENED.schema,

  donation.DONATION_RECEIVED.schema,

  providerOrder.ORGANIZATION_WITHDRAWAL_STARTED.schema,
  providerOrder.ORGANIZATION_WITHDRAWAL_PAID_OUT.schema,
  providerOrder.ORGANIZATION_WITHDRAWAL_FAILED.schema,

  health.SYSTEM_HEALTH_ALERT.schema,
  agent.RECOMMENDATION_READY.schema,
  agent.DELIVERY_EVIDENCE_FLAGGED.schema,
  agent.MISSION_STALLED.schema,
]);

export type NotificationType = keyof typeof registry;
export const notificationKinds = Object.fromEntries(Object.entries(registry).map(([type, { kind }]) => [type, kind])) as Record<
  NotificationType,
  NotificationKind
>;

export type NotifySpec = z.infer<typeof notifySpecSchema>;
