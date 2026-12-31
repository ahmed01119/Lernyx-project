import {
  APP_PLATFORM_HEADER,
  APP_PLATFORMS,
  APP_VERSION_HEADER,
  type AppPlatform,
  meetsAppVersion,
} from '@edu/shared';
import type { NextFunction, Request, Response } from 'express';
import type { Env } from '../../config/env.js';
import { AppError } from '../errors/app-error.js';
import { requestContext } from '../request-context/request-context.js';

const UPGRADE_REQUIRED = 426;

type Minimums = Pick<Env, 'APP_MIN_VERSION_ANDROID' | 'APP_MIN_VERSION_IOS'>;

/**
 * Notes a call from the phone app (M11.1) in the request context, and refuses an app older than
 * the oldest one served. The website sends no such headers and is not affected.
 */
export function appClientMiddleware(env: Minimums) {
  const minimum: Record<AppPlatform, string> = {
    ANDROID: env.APP_MIN_VERSION_ANDROID,
    IOS: env.APP_MIN_VERSION_IOS,
  };
  return (req: Request, _res: Response, next: NextFunction): void => {
    const name = req.header(APP_PLATFORM_HEADER);
    const platform = APP_PLATFORMS.find((p) => p === name);
    if (!platform) {
      next();
      return;
    }
    const version = req.header(APP_VERSION_HEADER) ?? '';
    if (!meetsAppVersion(version, minimum[platform])) {
      next(new AppError('APP_UPDATE_REQUIRED', UPGRADE_REQUIRED));
      return;
    }
    const context = requestContext.get();
    if (context) context.app = { platform, version };
    next();
  };
}
