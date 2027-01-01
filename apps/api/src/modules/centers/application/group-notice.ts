import type { Notice } from '../../notifications/application/notifier.js';

/** A group's online session about to start, or open now: the link is the group's room (M7.4). */
export function groupNotice(
  kind: 'LIVE_SOON' | 'LIVE_STARTED',
  group: { id: string; name: string },
  center: string,
): Notice {
  return { kind, params: { title: group.name, course: center }, link: `/t/{slug}/g/${group.id}` };
}
