import type { AccessTarget } from '@edu/shared';

/** The student's page of what a receipt or a grant opened (M4.2 links; `{slug}` is filled in). */
export function targetLink(target: AccessTarget): string {
  return target.kind === 'COURSE' ? `/t/{slug}/c/${target.id}` : `/t/{slug}/b/${target.id}`;
}
