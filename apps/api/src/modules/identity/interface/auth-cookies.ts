import { randomBytes } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError } from '../../../common/errors/app-error.js';
import { safeEqual } from '../infrastructure/secrets.js';

// Web clients keep the refresh token in an httpOnly cookie limited to the auth endpoints, plus a
// readable CSRF cookie that must be echoed in a header (double submit, section 14.2).
export const REFRESH_COOKIE = 'lernova_rt';
export const CSRF_COOKIE = 'lernova_csrf';
export const CSRF_HEADER = 'x-csrf-token';
const REFRESH_PATH = '/api/v1/auth';

export function setAuthCookies(
  res: Response,
  refreshToken: string,
  expiresAt: Date,
  secure: boolean,
): void {
  const common = { secure, sameSite: 'strict' as const, expires: expiresAt };
  res.cookie(REFRESH_COOKIE, refreshToken, { ...common, httpOnly: true, path: REFRESH_PATH });
  res.cookie(CSRF_COOKIE, randomBytes(24).toString('base64url'), {
    ...common,
    httpOnly: false,
    path: '/',
  });
}

export function clearAuthCookies(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE, {
    secure,
    sameSite: 'strict',
    httpOnly: true,
    path: REFRESH_PATH,
  });
  res.clearCookie(CSRF_COOKIE, { secure, sameSite: 'strict', path: '/' });
}

/**
 * The refresh token from the body (mobile) or from the cookie (web). A cookie-based request must
 * carry the CSRF header matching the CSRF cookie, which another site can neither read nor set.
 */
export function readRefreshToken(
  req: Request,
  bodyToken: string | undefined,
): { token?: string; fromCookie: boolean } {
  if (bodyToken) return { token: bodyToken, fromCookie: false };
  const cookies = req.cookies as Record<string, string | undefined>;
  const token = cookies[REFRESH_COOKIE];
  if (!token) return { fromCookie: true };
  const csrfCookie = cookies[CSRF_COOKIE];
  const csrfHeader = req.header(CSRF_HEADER);
  if (!csrfCookie || !csrfHeader || !safeEqual(csrfCookie, csrfHeader)) {
    throw new AppError('AUTH_CSRF_FAILED', HttpStatus.FORBIDDEN);
  }
  return { token, fromCookie: true };
}
