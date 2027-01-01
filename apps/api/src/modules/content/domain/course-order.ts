// The fixed order of a course (M3.4, D88), as pure rules.

export interface OrderEntry {
  id: string;
  kind: 'LESSON' | 'EXAM' | 'ASSIGNMENT';
  title: string;
  /** The student may open it apart from the order: released, and held or free. */
  openable: boolean;
  /** Something to finish: a lesson with no video or file has nothing to finish, so it is skipped. */
  counts: boolean;
  finished: boolean;
  /** Set on a part of a lesson split by exams after its videos (M3.4b): the lesson it belongs to. */
  lessonId?: string;
}

/**
 * For each entry in order, the earlier entry the student must finish first. An entry opens once
 * every earlier entry the student may open is finished, so a free lesson stays open to someone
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

export interface SplitVideo {
  id: string;
  /** Watched to the share that finishes a lesson. */
  finished: boolean;
}

/**
 * The order with lessons split at the videos exams follow (M3.4b): the lesson's videos up to the
 * tied one, then the exams tied to it, then the next videos, and so on. A part is finished when its
 * videos are, or when the whole lesson is. The first part keeps the lesson's id, so the lesson
 * page waits for what came before it; `partOf` says which entry each video belongs to.
 */
export function splitAtVideos(
  items: OrderEntry[],
  ties: Map<string, { lessonId: string; videoId: string }>,
  videosOf: Map<string, SplitVideo[]>,
): { entries: OrderEntry[]; partOf: Map<string, string> } {
  const entries: OrderEntry[] = [];
  const partOf = new Map<string, string>();
  const placed = new Set<string>();
  for (const item of items) {
    if (placed.has(item.id)) continue;
    const tied = items.filter((e) => ties.get(e.id)?.lessonId === item.id);
    const videos = videosOf.get(item.id) ?? [];
    if (item.kind === 'EXAM' || !tied.length) {
      entries.push(item);
      continue;
    }
    const part = (from: number, to: number): OrderEntry => {
      const slice = videos.slice(from, to);
      const id = from === 0 ? item.id : `${item.id}@${videos[from].id}`;
      for (const v of slice) partOf.set(v.id, id);
      return {
        ...item,
        id,
        lessonId: item.id,
        finished: item.finished || slice.every((v) => v.finished),
      };
    };
    let from = 0;
    videos.forEach((video, at) => {
      const after = tied.filter((e) => ties.get(e.id)?.videoId === video.id);
      if (!after.length) return;
      entries.push(part(from, at + 1));
      for (const e of after) {
        entries.push(e);
        placed.add(e.id);
      }
      from = at + 1;
    });
    if (from < videos.length) entries.push(part(from, videos.length));
  }
  return { entries, partOf };
}
