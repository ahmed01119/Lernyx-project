// The fixed order of a course (M3.4, D88), as pure rules.

export interface OrderEntry {
  id: string;
  kind: 'LESSON' | 'EXAM';
  title: string;
  /** The student may open it apart from the order: released, and held or free. */
  openable: boolean;
  /** Something to finish: a lesson with no video or file has nothing to finish, so it is skipped. */
  counts: boolean;
  finished: boolean;
}

/**
 * For each item in outline order, the earlier item the student must finish first. An item opens
 * once every earlier item the student may open is finished, so a free lesson stays open to someone
 * who has not bought the course, and items not released yet hold no one back.
 */
export function orderBlocks(items: OrderEntry[]): Map<string, OrderEntry> {
  const blocked = new Map<string, OrderEntry>();
  let first: OrderEntry | null = null;
  for (const item of items) {
    if (first) blocked.set(item.id, first);
    else if (item.openable && item.counts && !item.finished) first = item;
  }
  return blocked;
}
