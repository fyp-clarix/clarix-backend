// session/request-origin.ts
import type { Request } from 'express';

// Browsers send Origin on cross-origin and on same-origin POSTs; Referer is the fallback.
export function getRequestOrigin(req: Request): string | undefined {
  const origin = req.headers.origin;
  if (origin && origin !== 'null') return origin;

  const referer = req.headers.referer;
  if (!referer) return undefined;

  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}
