import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  RedirectCommand,
  provideRouter,
  type RouterStateSnapshot,
  type UrlTree,
} from '@angular/router';
import type { AdminSession } from '@edu/shared';
import { AdminAccess } from '../admin/admin-access';
import { adminGuard, adminVerifyGuard } from './guards';

function run(guard: typeof adminGuard, session: AdminSession, url = '/admin') {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AdminAccess, useValue: { load: () => Promise.resolve(session) } },
    ],
  });
  return TestBed.runInInjectionContext(() =>
    guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
  ) as Promise<boolean | UrlTree | RedirectCommand>;
}

const NOT_ADMIN = { isAdmin: false, mfaVerified: false, mfaExpiresAt: null };
const UNVERIFIED = { isAdmin: true, mfaVerified: false, mfaExpiresAt: null };
const VERIFIED = { isAdmin: true, mfaVerified: true, mfaExpiresAt: '2099-01-01T00:00:00Z' };

describe('adminGuard', () => {
  it('shows "not found" to everyone else, keeping the address', async () => {
    const result = await run(adminGuard, NOT_ADMIN);
    expect(result).toBeInstanceOf(RedirectCommand);
    const command = result as RedirectCommand;
    expect(command.redirectTo.toString()).toBe('/not-found');
    expect(command.navigationBehaviorOptions?.skipLocationChange).toBe(true);
  });

  it('sends an admin without the code to the code page, then back', async () => {
    const result = await run(adminGuard, UNVERIFIED, '/admin/account');
    expect(result.toString()).toBe('/admin/verify?next=%2Fadmin%2Faccount');
  });

  it('opens for a verified admin', async () => {
    expect(await run(adminGuard, VERIFIED)).toBe(true);
  });
});

describe('adminVerifyGuard', () => {
  it('is closed to non-admins and skipped once verified', async () => {
    expect(await run(adminVerifyGuard, NOT_ADMIN)).toBeInstanceOf(RedirectCommand);
    expect((await run(adminVerifyGuard, VERIFIED)).toString()).toBe('/admin');
    expect(await run(adminVerifyGuard, UNVERIFIED)).toBe(true);
  });
});
