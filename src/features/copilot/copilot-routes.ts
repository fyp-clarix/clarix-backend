// The only writes the copilot may ever prepare for a user (2026-12-01): each needs the user's confirmation on a
// card, and the API still checks the user's own permissions when it runs. Money moves only as a donation;
// top-ups, withdrawals, organization payouts, sign-in and the copilot's own confirm routes are never here.
const ID = '[0-9a-f-]{36}';
const route = (method: string, template: string) => ({
  method,
  pattern: new RegExp(`^${template.replaceAll(':id', ID)}$`),
});

export const COPILOT_WRITE_ROUTES = [
  // Requests, appeals and donations
  route('POST', '/events/:id/requests'),
  route('POST', '/appeals'),
  route('PATCH', '/requests/:id'),
  route('POST', '/requests/:id/items'),
  route('PATCH', '/requests/:id/items/:id'),
  route('POST', '/requests/:id/items/:id/donations'),
  // Profile and notifications
  route('PUT', '/auth/me/avatar'),
  route('POST', '/notifications/read-all'),
  route('POST', '/notifications/:id/read'),
  // Organizations, members and stock
  route('POST', '/organizations'),
  route('POST', '/organizations/:id/members'),
  route('PATCH', '/organizations/:id/members/:id'),
  route('POST', '/organizations/:id/members/:id/deactivate'),
  route('PUT', '/organizations/:id/logo'),
  route('POST', '/organizations/:id/inventory'),
  route('PATCH', '/organizations/:id/inventory/:id'),
  route('PUT', '/organizations/:id/inventory/:id/image'),
  // Events and participation
  route('POST', '/admin/events'),
  route('PUT', '/admin/events/:id/cover'),
  route('POST', '/admin/events/:id/lead-invitation'),
  route('PUT', '/admin/events/:id/featured'),
  route('POST', '/events/:id/participants'),
  route('POST', '/organizations/:id/participations/:id/(accept|decline)'),
  // Allocation, missions and volunteers
  route('POST', '/organizations/:id/events/:id/assignments'),
  route('POST', '/organizations/:id/events/:id/assignments/:id/withdraw'),
  route('POST', '/organizations/:id/event-assignments/:id/(accept|reject)'),
  route('POST', '/organizations/:id/missions/:id/volunteers'),
  route('POST', '/volunteer-assignments/:id/(accept|decline)'),
  route('POST', '/missions/:id/completion'),
  route('POST', '/missions/:id/cancel'),
  route('POST', '/recommendations/:id/(approve|reject)'),
  route('POST', '/requests/:id/urgency/override'),
  route('DELETE', '/requests/:id/urgency/override'),
  // Administration
  route('POST', '/admin/organizations/:id/(approve|reject)'),
  route('POST', '/admin/accounts/:id/(suspend|reactivate)'),
] as const;

export const isCopilotWritable = (method: string, path: string) =>
  COPILOT_WRITE_ROUTES.some((r) => r.method === method && r.pattern.test(path));

/** The upload routes a chat attachment may go to, with the form field and how many files each takes. */
const ATTACHMENT_ROUTES = [
  { ...route('PUT', '/auth/me/avatar'), field: 'file', maxFiles: 1 },
  { ...route('PUT', '/organizations/:id/logo'), field: 'file', maxFiles: 1 },
  { ...route('PUT', '/admin/events/:id/cover'), field: 'file', maxFiles: 1 },
  {
    ...route('PUT', '/organizations/:id/inventory/:id/image'),
    field: 'file',
    maxFiles: 1,
  },
  {
    ...route('POST', '/missions/:id/completion'),
    field: 'photos',
    maxFiles: 5,
  },
] as const;

export const attachmentRoute = (method: string, path: string) =>
  ATTACHMENT_ROUTES.find((r) => r.method === method && r.pattern.test(path)) ??
  null;

const DONATION_ROUTE = route('POST', '/requests/:id/items/:id/donations');

/**
 * What a nudge may propose (2026-12-16): a copilot-writable route with a plain JSON body. Never money (a donation
 * needs the full confirm card) and never an upload, since one tap approves every step of a nudge.
 */
export const isNudgeWritable = (method: string, path: string) =>
  isCopilotWritable(method, path) &&
  !attachmentRoute(method, path) &&
  !(DONATION_ROUTE.method === method && DONATION_ROUTE.pattern.test(path));
