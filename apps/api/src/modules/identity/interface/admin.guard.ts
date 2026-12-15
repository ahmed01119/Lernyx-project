import { type CanActivate, HttpStatus, Injectable, UseGuards } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { AdminAuthService } from '../application/admin-auth.service.js';

/**
 * Platform layer of authorization (section 10.3): Super Admin with a TOTP-verified session.
 * Marks the request as platform admin, which lets row-level security show every workspace.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly adminAuth: AdminAuthService) {}

  async canActivate(): Promise<boolean> {
    const store = requestContext.get();
    if (!store?.userId || !store.sessionId) {
      throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    }
    const result = await this.adminAuth.check(store.userId, store.sessionId);
    // Non-admins get the same answer as a missing route, so admin endpoints are not advertised.
    if (result === 'NOT_ADMIN') throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    if (result === 'MFA_REQUIRED') throw new AppError('ADMIN_MFA_REQUIRED', HttpStatus.FORBIDDEN);
    store.platformAdmin = true;
    return true;
  }
}

/** Super Admin endpoints. Runs after the global AuthGuard. */
export const AdminRoute = () => UseGuards(AdminGuard);
