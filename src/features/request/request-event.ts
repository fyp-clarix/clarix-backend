// Appeals (2026-12-01) are requests without an event. They hold only funds items, so no proposal, commitment
// or mission ever points at one: code on those paths reads the event through this guard.
export function eventOf<T>(event: T | null): T {
  if (event === null) throw new Error('An appeal has no event: it never reaches proposals or missions');
  return event;
}
