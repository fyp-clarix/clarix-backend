import { z } from 'zod';
import { accountActivityLogActions as account } from '../account/account.activity-log.js';
import { organizationActivityLogActions as org } from '../organization/organization.activity-log.js';
import { membershipActivityLogActions as membership } from '../organization/membership/membership.activity-log.js';
import { inventoryActivityLogActions as inventory } from '../organization/inventory/inventory.activity-log.js';
import { eventActivityLogActions as event } from '../event/event.activity-log.js';
import { requestActivityLogActions as request } from '../request/request.activity-log.js';
import { missionActivityLogActions as mission } from '../mission/mission.activity-log.js';
import { donationActivityLogActions as donation } from '../donation/donation.activity-log.js';
import { providerOrderActivityLogActions as providerOrder } from '../payment/provider-order/provider-order.activity-log.js';
import { agentActivityLogActions as agent } from '../agent/agent.activity-log.js';

// Each feature defines its own actions, with an explicit allowlist of safe fields, in a
// <feature>.activity-log.ts file. This union is the registry of every allowed action:
// add new actions to it, or ActivityLogService.record rejects them.
export const recordActivityLogSchema = z.discriminatedUnion('action', [
  account.ACCOUNT_REGISTERED,
  account.ACCOUNT_SUSPENDED,
  account.ACCOUNT_REACTIVATED,

  org.ORGANIZATION_APPLIED,
  org.ORGANIZATION_APPROVED,
  org.ORGANIZATION_REJECTED,
  org.ORGANIZATION_LOGO_CHANGED,
  membership.MEMBERSHIP_ADDED,

  membership.MEMBERSHIP_ROLE_CHANGED,
  membership.MEMBERSHIP_DEACTIVATED,
  membership.MEMBERSHIP_VOLUNTEER_CHANGED,
  
  inventory.INVENTORY_CREATED,
  inventory.INVENTORY_UPDATED,
  inventory.INVENTORY_IMAGE_CHANGED,

  event.EVENT_CREATED,
  event.EVENT_ACTIVATED,
  event.EVENT_INVITATION_SENT,
  event.EVENT_INVITATION_ACCEPTED,
  event.EVENT_INVITATION_DECLINED,
  event.EVENT_STOCK_CONTRIBUTED,
  event.EVENT_COVER_CHANGED,
  event.EVENT_FEATURE_CHANGED,

  request.AID_REQUEST_CREATED,
  request.AID_REQUEST_UPDATED,
  request.REQUEST_ITEM_ADDED,
  request.REQUEST_ITEM_UPDATED,

  mission.ASSIGNMENT_PROPOSED,
  mission.ASSIGNMENT_WITHDRAWN,
  mission.ASSIGNMENT_REJECTED,
  mission.ASSIGNMENT_ACCEPTED,
  mission.VOLUNTEER_OFFERED,
  mission.VOLUNTEER_ACCEPTED,
  mission.VOLUNTEER_DECLINED,
  mission.MISSION_COMPLETED,
  mission.COMMITMENT_CANCELLED,

  donation.DONATION_CREATED,
  donation.DONATION_CONFIRMED,
  donation.DONATION_FAILED,

  providerOrder.PROVIDER_ORDER_CREATED,
  providerOrder.PROVIDER_ORDER_UPDATED,
  providerOrder.OFF_RAMP_DEPOSIT_SENT,

  agent.RECOMMENDATION_APPROVED,
  agent.RECOMMENDATION_REJECTED,
  agent.URGENCY_OVERRIDDEN,
  agent.URGENCY_OVERRIDE_CLEARED,
]);

/**
 * A request-wide correlation id, kept in the request's CLS context (2026-12-16). SessionGuard sets it to the
 * PendingAction id when a delegated token makes a confirmed write, and ActivityLogService.record then puts it on
 * every entry that request logs (in place of the service's own grouping id, which only ever groups one request).
 */
export const ACTIVITY_CORRELATION_ID = Symbol('activity-correlation-id');

export const activityLogPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

export type RecordActivityLogInput = z.infer<typeof recordActivityLogSchema>;
export type ActivityLogPageInput = z.input<typeof activityLogPageSchema>;
export type ActivityLogPage = z.output<typeof activityLogPageSchema>;
