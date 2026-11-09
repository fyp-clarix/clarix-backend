import { z } from 'zod';
import { accountActivityLogActions as account } from '../account/account.activity-log.js';
import { organizationActivityLogActions as org } from '../organization/organization.activity-log.js';
import { membershipActivityLogActions as membership } from '../organization/membership/membership.activity-log.js';
import { inventoryActivityLogActions as inventory } from '../organization/inventory/inventory.activity-log.js';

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
  membership.MEMBERSHIP_ADDED,

  membership.MEMBERSHIP_ROLE_CHANGED,
  membership.MEMBERSHIP_DEACTIVATED,
  membership.MEMBERSHIP_VOLUNTEER_CHANGED,
  
  inventory.INVENTORY_CREATED,
  inventory.INVENTORY_UPDATED,
]);

export const activityLogPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

export type RecordActivityLogInput = z.infer<typeof recordActivityLogSchema>;
export type ActivityLogPageInput = z.input<typeof activityLogPageSchema>;
export type ActivityLogPage = z.output<typeof activityLogPageSchema>;
