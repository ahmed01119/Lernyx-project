import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError } from '../../../common/errors/app-error.js';
import { IS_PUBLIC } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { TokenService } from '../infrastructure/token.service.js';

/**
 * First guard of the pipeline (section 10.3): verifies the Bearer access token and puts the
 * user and session into the request context. Registered globally, so new endpoints are
 * protected unless marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const header = context.switchToHttp().getRequest<Request>().header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const claims = token ? await this.tokens.verifyAccessToken(token) : null;
    if (!claims) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);

    const store = requestContext.get();
    if (store) {
      store.userId = claims.userId;
      store.sessionId = claims.sessionId;
    }
    return true;
  }
}
