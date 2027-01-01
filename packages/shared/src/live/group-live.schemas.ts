import type { GroupMode } from '../centers/group.schemas.js';
import type { LiveState } from './live.schemas.js';

// A center group's online sessions (M7.4, D110): a session of an ONLINE or BOTH group, given in the
// same rooms as teachers' live classes. Its time comes from the group's weekly slots.

export const GROUP_LIVE_LIMITS = {
  /** A session may be opened until this long after its end; later it is a session missed. */
  openAfterMinutes: 60,
  /** Past online sessions shown on the group's page. */
  recent: 8,
} as const;

/** Whether a group's sessions can be given online. */
export const meetsOnline = (mode: GroupMode): boolean => mode !== 'IN_PERSON';

/** One session of a group, for its teacher and the center's team. */
export interface GroupLiveDetail {
  /** The session's id. */
  id: string;
  group: { id: string; name: string; mode: GroupMode };
  teacherName: string;
  startsAt: string;
  durationMinutes: number;
  state: LiveState;
  /** The first opening; null while never opened. */
  startedAt: string | null;
  endedAt: string | null;
  /** When it may be opened, and until when. */
  opensAt: string;
  closesAt: string;
  /** The acting member may give it: the group's teacher, or who manages live classes. */
  canHost: boolean;
  /** The platform's meeting room is set up. */
  ready: boolean;
}

/** A group's online room as its student sees it: the session open now, or the next one. */
export interface StudentGroupLive {
  group: { id: string; name: string; mode: GroupMode };
  center: { slug: string; name: string };
  teacherName: string;
  /** Null when no session is to come. */
  session: {
    id: string;
    startsAt: string;
    durationMinutes: number;
    state: LiveState;
    canJoin: boolean;
  } | null;
  /** The server's clock, for the countdown. */
  now: string;
}
