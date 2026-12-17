import { inject, Injectable } from '@angular/core';
import type { Permission } from '@edu/shared';
import { type CanActivateFn, Router, type UrlTree } from '@angular/router';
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

/**
 * Where a signed-in user lands: their active workspace console, the teacher application while the
 * workspace is not active yet, or the student area.
 */
@Injectable({ providedIn: 'root' })
export class Landing {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly workspaces = inject(WorkspaceContext);

  async url(): Promise<UrlTree> {
    const mine = await this.workspaces.mine().catch(() => []);
    const active = mine.find((w) => w.status === 'ACTIVE');
    if (active) return this.router.createUrlTree(['/w', active.slug]);
    // A teacher who has not applied yet has no role at all (sign-up as TEACHER does not make a student).
    const roles = this.auth.user()?.roles ?? [];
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
