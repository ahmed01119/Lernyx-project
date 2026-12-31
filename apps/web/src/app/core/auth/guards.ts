import { inject, Injectable } from '@angular/core';
import type { Permission } from '@edu/shared';
import {
  type CanActivateFn,
  type CanMatchFn,
  RedirectCommand,
  type ResolveFn,
  Router,
  type UrlTree,
} from '@angular/router';
import { AdminAccess } from '../admin/admin-access';
import { NATIVE_APP } from '../native/native-app';
import { PlatformContext } from '../platform/platform-context';
import { WorkspaceContext } from '../workspace/workspace-context';
import { AuthService } from './auth.service';

/** Pages behind sign-in. */
export const signedInGuard: CanActivateFn = (_route, state) => {
  if (inject(AuthService).status() === 'authenticated') return true;
  return inject(Router).createUrlTree(['/auth/login'], { queryParams: { next: state.url } });
};

/** Sign-in pages: a signed-in user goes to their home instead. */
export const signedOutGuard: CanActivateFn = () => {
  if (inject(AuthService).status() !== 'authenticated') return true;
  return inject(Router).createUrlTree(['/']);
};

/** The phone app (D124) is for students and parents; the others are told to use the website. */
export function appHome(roles: readonly string[]): string {
  if (roles.includes('STUDENT')) return '/learn';
  return roles.includes('PARENT') ? '/family' : '/website-only';
}

/**
 * Where a signed-in user lands: their active workspace console, the teacher application while the
 * workspace is not active yet, the parent's area, or the student area.
 */
@Injectable({ providedIn: 'root' })
export class Landing {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly workspaces = inject(WorkspaceContext);
  private readonly admin = inject(AdminAccess);
  private readonly platform = inject(PlatformContext);
  private readonly native = inject(NATIVE_APP);

  async url(): Promise<UrlTree> {
    // A teacher's own platform has the student area only; consoles stay on Lernova (M2.5b).
    if (this.platform.brand()) return this.router.createUrlTree(['/learn']);
    if (this.native) return this.router.createUrlTree([appHome(this.auth.user()?.roles ?? [])]);
    const mine = await this.workspaces.mine().catch(() => []);
    // With several workspaces (M5.2), the one opened last; else the first.
    const usable = mine.filter((w) => w.status === 'ACTIVE');
    const active = usable.find((w) => w.slug === this.workspaces.last()) ?? usable[0];
    if (active) return this.router.createUrlTree(['/w', active.slug]);
    // Someone invited to a team, with no console yet, answers the invitation first (M4.1).
    if (await this.workspaces.hasInvitations()) return this.router.createUrlTree(['/invitations']);
    // A Super Admin with no console of their own opens the admin area.
    if ((await this.admin.load()).isAdmin) return this.router.createUrlTree(['/admin']);
    // A teacher who has not applied yet has no role at all (sign-up as TEACHER does not make a student).
    // A center waiting for review, with no teacher application of its own (M5.1).
    if (
      mine.some((w) => w.isOwner && w.type === 'CENTER') &&
      !mine.some((w) => w.type === 'TEACHER')
    ) {
      return this.router.createUrlTree(['/center']);
    }
    const roles = this.auth.user()?.roles ?? [];
    // A parent's account (M6.1), unless it also studies or applied to teach.
    if (roles.includes('PARENT') && !roles.includes('STUDENT') && !mine.some((w) => w.isOwner)) {
      return this.router.createUrlTree(['/family']);
    }
    const teacher =
      roles.includes('TEACHER') || mine.some((w) => w.isOwner) || !roles.includes('STUDENT');
    return this.router.createUrlTree([teacher ? '/teacher' : '/learn']);
  }

  async go(next?: string | null): Promise<void> {
    if (next?.startsWith('/') && !next.startsWith('//') && !next.startsWith('/auth')) {
      await this.router.navigateByUrl(next);
      return;
    }
    await this.router.navigateByUrl(await this.url());
  }
}

/** The landing page (/): visitors see it; signed-in users go to their home. */
export const publicHomeGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  if (auth.status() !== 'authenticated') return true;
  return inject(Landing).url();
};

/** /w/:slug: opens the workspace or sends the user home. */
export const workspaceGuard: CanActivateFn = async (route) => {
  const context = inject(WorkspaceContext);
  const router = inject(Router);
  const ok = await context.open(route.paramMap.get('slug') ?? '');
  return ok || router.createUrlTree(['/']);
};

/** A workspace page that needs a permission; without it the member goes to the console home. */
export const permissionGuard =
  (permission: Permission): CanActivateFn =>
  (route) => {
    if (inject(WorkspaceContext).can(permission)) return true;
    const slug = route.pathFromRoot.map((r) => r.paramMap.get('slug')).find(Boolean);
    return inject(Router).createUrlTree(slug ? ['/w', slug] : ['/']);
  };

/**
 * Admin pages (section 10.7). Everyone else sees "page not found" at the same address, as the API
 * answers 404, so the area is not advertised. An admin who has not passed the code on this device
 * goes to the code page first.
 */
export const adminGuard: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  const session = await inject(AdminAccess).load();
  if (!session.isAdmin) return notFound(router);
  if (!session.mfaVerified) {
    return router.createUrlTree(['/admin/verify'], { queryParams: { next: state.url } });
  }
  return true;
};

/** The admin code page: only for admins, and only until the code is accepted. */
export const adminVerifyGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const session = await inject(AdminAccess).load(true);
  if (!session.isAdmin) return notFound(router);
  return session.mfaVerified ? router.createUrlTree(['/admin']) : true;
};

/** Routes only a teacher's own platform has (M2.5b): its home is the teacher's page. */
export const onPlatform: CanMatchFn = () => !!inject(PlatformContext).brand();

/** A center's platform (M5.4b): its home is the center's page. */
export const onCenterPlatform: CanMatchFn = () =>
  inject(PlatformContext).brand()?.workspaceType === 'CENTER';

/** Routes only Lernova itself has: the landing page, consoles, the admin area. */
export const offPlatform: CanMatchFn = () => !inject(PlatformContext).brand();

/** A platform that was stopped or left the plan. */
export const endedPlatform: CanMatchFn = () => !!inject(PlatformContext).ended();

/** `<address>.<domain>` with no platform behind it. */
export const unknownPlatform: CanMatchFn = () => inject(PlatformContext).unknown();

/** The platform's teacher, for its home page. */
export const platformSlug: ResolveFn<string> = () => inject(PlatformContext).brand()?.slug ?? '';

/** Teacher pages and payments on a platform: that teacher's only; others are "not found". */
export const platformTeacher: CanActivateFn = (route) => {
  const brand = inject(PlatformContext).brand();
  if (!brand || route.paramMap.get('slug')?.toLowerCase() === brand.slug) return true;
  return notFound(inject(Router));
};

/** Shows the not-found page while keeping the address the user typed. */
function notFound(router: Router): RedirectCommand {
  return new RedirectCommand(router.parseUrl('/not-found'), { skipLocationChange: true });
}
