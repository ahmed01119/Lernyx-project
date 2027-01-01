import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { PublicApi } from './public.api';

/**
 * A center's page lives at /c/:slug (M5.4a): its address under /t/ forwards there. Its course
 * and book pages keep the /t/:slug/… form, so only the page itself is checked. Anything else
 * (not found, offline) is left to the page to show.
 */
export const centerAddress: CanActivateFn = async (route) => {
  const api = inject(PublicApi);
  const router = inject(Router);
  const slug = route.paramMap.get('slug') ?? '';
  try {
    const page = await api.teacher(slug);
    return page.kind === 'CENTER' ? router.createUrlTree(['/c', page.slug]) : true;
  } catch {
    return true;
  }
};
