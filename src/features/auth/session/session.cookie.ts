import type { CookieOptions, Response } from 'express';
import { SESSION_COOKIE_NAME, SESSION_ABSOLUTE_TTL_MS } from './session.constants.js';

const sessionCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...sessionCookieOptions,
    maxAge: SESSION_ABSOLUTE_TTL_MS,
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions);
}
