// What travels between backend instances over Redis. A message names a resource and the topics that may want it;
// each instance's stream hub then builds the payload per connection, with the same permission checks as the REST
// read, so no data crosses Redis and a viewer only ever receives what they could fetch.

export const LIVE_RESOURCES = [
  'notification',
  'unread-count',
  'wallet',
  'organization-wallet',
  // One top-up or withdrawal, for the page waiting on it (a top-up isn't in the wallet until confirmed).
  'provider-order',
  'request',
  'event',
  'public-event',
  // An appeal: a funds-only request outside any event, public like an event (2026-12-01).
  'public-appeal',
  'mission',
  'assignment',
  'participation',
  'volunteer-assignment',
  'money-trail',
  'organization-application',
  'admin-event',
] as const;
export type LiveResource = (typeof LIVE_RESOURCES)[number];

export type LiveMessage =
  | { resource: LiveResource; id: string; topics: string[] }
  // A membership or participation changed: the streams of that account, or of that organization's members, work
  // out their topics again. A suspended account's streams close.
  | { control: 'refresh-account' | 'close-account'; accountId: string }
  | { control: 'refresh-organization'; organizationId: string };

// Topics a connection can hold. Assigned when it connects (stream/live-topics.ts), never chosen by the client.
export const topic = {
  account: (accountId: string) => `account:${accountId}`,
  organization: (organizationId: string) => `org:${organizationId}`,
  // Only for the organization's ORG_ADMINs and LEAD_COORDINATORs, who see and move its wallet (2026-11-26).
  organizationWallet: (organizationId: string) => `org:${organizationId}:wallet`,
  // Every active member of an organization invited to or taking part in the event.
  event: (eventId: string) => `event:${eventId}`,
  admin: 'admin',
  publicEvents: 'public:events',
  transparency: 'public:transparency',
};

// What a committed action leaves to publish (LivePublisher queues them; LiveRouter turns them into messages).
export type LiveEntry =
  | { type: 'activity'; action: string; subjectType: string; subjectId: string; safeAfter?: unknown }
  | { type: 'notification'; recipientId: string; notificationId: string }
  | { type: 'unread'; accountId: string };
