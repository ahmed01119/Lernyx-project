import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import { REFERRAL_KEPT_DAYS, referralCodeSchema } from '@edu/shared';

const keyOf = (slug: string) => `lx-referral:${slug.toLowerCase()}`;

/**
 * Remembers whose link opened a teacher's page (`?ref=`, M8.5) until the visitor pays, which may be
 * after making an account and some days later. The first link stays: that friend brought them.
 */
export const keepReferral: CanActivateFn = (route) => {
  const slug = route.paramMap.get('slug');
  const code = referralCodeSchema.safeParse(route.queryParamMap.get('ref'));
  if (slug && code.success && isPlatformBrowser(inject(PLATFORM_ID)) && !keptReferral(slug)) {
    try {
      localStorage.setItem(keyOf(slug), JSON.stringify({ code: code.data, at: Date.now() }));
    } catch {
      // Storage is off: the visit goes on without it.
    }
  }
  return true;
};

/** The code to send with a receipt to this teacher, if a link was opened lately. */
export function keptReferral(slug: string): string | null {
  try {
    const { code, at } = JSON.parse(localStorage.getItem(keyOf(slug)) ?? '{}') as {
      code?: string;
      at?: number;
    };
    return code && at && Date.now() - at < REFERRAL_KEPT_DAYS * 86_400_000 ? code : null;
  } catch {
    return null;
  }
}
