import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Per-request data available anywhere in the call chain without passing it around (section 7.1).
 * `userId` and `workspaceId` are filled in by the auth and workspace guards (M0.3, M0.4).
 */
export interface RequestContext {
  requestId: string;
  userId?: string;
  /** Refresh session behind the access token (identifies the device). */
  sessionId?: string;
  workspaceId?: string;
  /** Member id and effective permissions in the active workspace, set by the workspace guard. */
  memberId?: string;
  permissions?: readonly string[];
  /** Set by AdminGuard once the user is a Super Admin with a verified TOTP for this session. */
  platformAdmin?: boolean;
  ip?: string;
  userAgent?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run<T>(context: RequestContext, fn: () => T): T {
    return storage.run(context, fn);
  },
  /** The current request's context, or undefined outside a request (e.g. worker jobs). */
  get(): RequestContext | undefined {
    return storage.getStore();
  },
};

export const REQUEST_ID_HEADER = 'x-request-id';

// Accept a caller-supplied id (e.g. from Cloudflare or the web app) only if it is short and safe to log.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Express middleware: opens the request context and echoes the request id in the response. */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(REQUEST_ID_HEADER);
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, requestId);
  requestContext.run({ requestId, ip: req.ip, userAgent: req.header('user-agent') }, next);
}
