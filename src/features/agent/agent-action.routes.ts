// Reads an approved action's stored call (method and path) to say whose history it belongs in and which event it
// is about, with no column for either (2026-12-16). Only the routes listed here appear in a history: a route that
// is missing, or a personal one (a donation, a profile picture, reading notifications, applying for an
// organization), is never shown to anyone else. Keep it in step with COPILOT_WRITE_ROUTES (copilot-routes.ts).

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * Whose history a route's actions belong in:
 * - `path`: the organization the path names;
 * - `actor`: the organization the approver belonged to when approving;
 * - `request`: the organization that owns the request the path names;
 * - `as-organization`: the approver's organization, and only when the body asked on the organization's behalf;
 * - `recommendation`: the organization that reviews the suggestion the path names (none: the system admin);
 * - `admin`: the system admin's.
 */
export type ActionOwner =
  'path' | 'actor' | 'request' | 'as-organization' | 'recommendation' | 'admin';

/** The record whose event the action belongs to; `created-event` is the event the call itself made. */
export type ActionSubjectKind =
  | 'event'
  | 'participation'
  | 'assignment'
  | 'mission'
  | 'offer'
  | 'recommendation'
  | 'request'
  | 'created-event';

export type ActionRoute = {
  owner: ActionOwner;
  /** The organization the path names, for `path` owners. */
  organizationId: string | null;
  /** Null: the action belongs to no event ("General"). */
  subject: { kind: ActionSubjectKind; id: string | null } | null;
  /** The call makes a request (or appeal), so its activity-log entry names the new record. */
  createsRequest: boolean;
  /** The call can make a mission: a stock proposal (own stock commits at once) or an owner's acceptance. */
  mayCreateMission: boolean;
};

type Flag = 'creates-request' | 'may-create-mission';

type Definition = {
  method: string;
  pattern: RegExp;
  owner: ActionOwner;
  subject: ActionSubjectKind | null;
  flags: Flag[];
};

/** `:org` is the organization, `:subject` the record that carries the event, `:id` any other id. */
function route(
  method: string,
  template: string,
  owner: ActionOwner,
  subject: ActionSubjectKind | null = null,
  ...flags: Flag[]
): Definition {
  const source = template
    .replace(':org', `(?<org>${UUID})`)
    .replace(':subject', `(?<subject>${UUID})`)
    .replaceAll(':id', UUID);
  return {
    method,
    pattern: new RegExp(`^${source}$`),
    owner,
    subject,
    flags,
  };
}

const ROUTES: Definition[] = [
  // Requests and appeals. A person's own request is theirs alone; one made for an organization is its business.
  route(
    'POST',
    '/events/:subject/requests',
    'as-organization',
    'event',
    'creates-request',
  ),
  route('POST', '/appeals', 'as-organization', null, 'creates-request'),
  route('PATCH', '/requests/:subject', 'request', 'request'),
  route('POST', '/requests/:subject/items', 'request', 'request'),
  route('PATCH', '/requests/:subject/items/:id', 'request', 'request'),
  // Members and stock: the organization's own housekeeping, about no event.
  route('POST', '/organizations/:org/members', 'path'),
  route('PATCH', '/organizations/:org/members/:id', 'path'),
  route('POST', '/organizations/:org/members/:id/deactivate', 'path'),
  route('PUT', '/organizations/:org/logo', 'path'),
  route('POST', '/organizations/:org/inventory', 'path'),
  route('PATCH', '/organizations/:org/inventory/:id', 'path'),
  route('PUT', '/organizations/:org/inventory/:id/image', 'path'),
  // Events and participation
  route('POST', '/admin/events', 'admin', 'created-event'),
  route('PUT', '/admin/events/:subject/cover', 'admin', 'event'),
  route('POST', '/admin/events/:subject/lead-invitation', 'admin', 'event'),
  route('PUT', '/admin/events/:subject/featured', 'admin', 'event'),
  route('POST', '/events/:subject/participants', 'actor', 'event'),
  route(
    'POST',
    '/organizations/:org/participations/:subject/(?:accept|decline)',
    'path',
    'participation',
  ),
  // Allocation, missions and volunteers
  route(
    'POST',
    '/organizations/:org/events/:subject/assignments',
    'path',
    'event',
    'may-create-mission',
  ),
  route(
    'POST',
    '/organizations/:org/events/:subject/assignments/:id/withdraw',
    'path',
    'event',
  ),
  route(
    'POST',
    '/organizations/:org/event-assignments/:subject/accept',
    'path',
    'assignment',
    'may-create-mission',
  ),
  route(
    'POST',
    '/organizations/:org/event-assignments/:subject/reject',
    'path',
    'assignment',
  ),
  route(
    'POST',
    '/organizations/:org/missions/:subject/volunteers',
    'path',
    'mission',
  ),
  route(
    'POST',
    '/volunteer-assignments/:subject/(?:accept|decline)',
    'actor',
    'offer',
  ),
  route('POST', '/missions/:subject/completion', 'actor', 'mission'),
  route('POST', '/missions/:subject/cancel', 'actor', 'mission'),
  route(
    'POST',
    '/recommendations/:subject/(?:approve|reject)',
    'recommendation',
    'recommendation',
  ),
  route('POST', '/requests/:subject/urgency/override', 'actor', 'request'),
  route('DELETE', '/requests/:subject/urgency/override', 'actor', 'request'),
  // Administration
  route('POST', '/admin/organizations/:id/(?:approve|reject)', 'admin'),
  route('POST', '/admin/accounts/:id/(?:suspend|reactivate)', 'admin'),
];

/** What a stored call says about itself, or null for a route that belongs in nobody's history. */
export function readActionRoute(
  method: string,
  path: string,
): ActionRoute | null {
  for (const definition of ROUTES) {
    if (definition.method !== method) continue;
    const match = definition.pattern.exec(path);
    if (!match) continue;
    return {
      owner: definition.owner,
      organizationId: match.groups?.org ?? null,
      subject: definition.subject
        ? { kind: definition.subject, id: match.groups?.subject ?? null }
        : null,
      createsRequest: definition.flags.includes('creates-request'),
      mayCreateMission: definition.flags.includes('may-create-mission'),
    };
  }
  return null;
}

const APPROVE_SUGGESTION = new RegExp(`^/recommendations/${UUID}/approve$`);

/** A chat card that approves a suggestion: the suggestion's own history row tells what that did. */
export const approvesSuggestion = (method: string, path: string) =>
  method === 'POST' && APPROVE_SUGGESTION.test(path);
