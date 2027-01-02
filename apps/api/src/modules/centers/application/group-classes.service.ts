import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type GroupLiveDetail,
  type LiveAttendance,
  type LiveAttendee,
  type LiveTicket,
  meetsOnline,
  type StudentGroupLive,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { HANDS, IN_ROOM_MS, JOINS } from '../../live/application/live-limits.js';
import { LIVE_ROOMS, type LiveRooms, roomOf } from '../../live/application/live-rooms.port.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { type ActingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import {
  currentSession,
  openWindow,
  sessionMinutes,
  sessionState,
} from '../domain/session-live.js';
import type { GroupSessionRow, StudyGroupRow } from '../infrastructure/centers.schema.js';
import {
  GroupClassRepository,
  type SessionOfGroup,
} from '../infrastructure/group-class.repository.js';
import { center, seesAll } from './center-member.js';
import { EnrollmentService } from './enrollment.service.js';
import { groupNotice } from './group-notice.js';
import { noteRoom } from './group-register.js';

/**
 * Center groups' sessions given online (M7.4, D110), in the rooms of the live classes. The
 * group's teacher gives them, as does a member who sees every group and holds
 * `live.session.manage`; whoever sees the group sees who came. A student with a place in the group
 * joins while the session is open.
 */
@Injectable()
export class GroupClassesService {
  private readonly logger = new Logger(GroupClassesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: GroupClassRepository,
    private readonly enrollment: EnrollmentService,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly limiter: RateLimiter,
    private readonly notifier: Notifier,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  // ---- The center ----

  async get(id: string): Promise<GroupLiveDetail> {
    const member = center();
    return this.database.transaction(async (tx) =>
      this.detail(tx, member, await this.load(tx, member, id)),
    );
  }

  /** Opens the session, or opens it again after it was ended. */
  async start(id: string): Promise<GroupLiveDetail> {
    const member = center();
    const open = await this.database.transaction(async (tx) => {
      const found = await this.loadToHost(tx, member, id);
      checkMayOpen(found);
      return sessionState(found.session) === 'LIVE' ? this.detail(tx, member, found) : null;
    });
    if (open) return open;
    // The room first, outside a transaction: a session never shows as open without its room.
    await this.rooms.open(roomOf(id));
    return this.database.transaction(async (tx) => {
      const found = await this.loadToHost(tx, member, id, true);
      checkMayOpen(found);
      const { session, group } = found;
      // A colleague opened it meanwhile.
      if (sessionState(session) === 'LIVE') return this.detail(tx, member, found);
      const now = new Date();
      const updated = await this.repo.mark(tx, id, {
        liveStartedAt: session.liveStartedAt ?? now,
        liveOpenedAt: now,
        liveEndedAt: null,
      });
      await this.audit.record(tx, {
        action: 'centers.session.start',
        entityType: 'group_session',
        entityId: id,
        after: { group: group.name, again: !!session.liveStartedAt },
      });
      // Told once: a session opened again after a mistake does not call everyone back.
      if (!session.liveStartedAt) {
        const students = await this.repo.accountsIn(tx, [group.id]);
        const name = await this.repo.centerName(tx, group.workspaceId);
        await this.notifier.notify(
          tx,
          students.get(group.id) ?? [],
          group.workspaceId,
          groupNotice('LIVE_STARTED', group, name),
        );
      }
      return this.detail(tx, member, { group, session: updated });
    });
  }

  /** Ends the session for everyone. */
  async end(id: string): Promise<GroupLiveDetail> {
    const member = center();
    await this.lastLook(member, id);
    const ended = await this.database.transaction(async (tx) => {
      const found = await this.loadToHost(tx, member, id, true);
      const { session, group } = found;
      if (!session.liveOpenedAt || session.liveEndedAt) return this.detail(tx, member, found);
      const updated = await this.repo.mark(tx, id, { liveEndedAt: new Date() });
      await this.audit.record(tx, {
        action: 'centers.session.end',
        entityType: 'group_session',
        entityId: id,
        after: { group: group.name },
      });
      return this.detail(tx, member, { group, session: updated });
    });
    // The session is over either way: open pages see that and leave the room by themselves.
    await this.rooms.close(roomOf(id)).catch((error: unknown) => {
      this.logger.warn(`Could not close the room of group session ${id}: ${String(error)}`);
    });
    return ended;
  }

  /** A host's seat in an open session. */
  async hostTicket(id: string): Promise<LiveTicket> {
    const member = center();
    await this.limiter.hit(JOINS, member.userId);
    const name = await this.database.transaction(async (tx) => {
      checkOpen((await this.loadToHost(tx, member, id)).session);
      return this.nameOf(tx, member.userId);
    });
    return this.rooms.ticket(roomOf(id), { identity: member.userId, name, host: true });
  }

  /** Lets a student in the room speak, or stops them. */
  async setSpeaker(id: string, studentId: string, allowed: boolean): Promise<void> {
    const member = center();
    await this.database.transaction(async (tx) =>
      checkOpen((await this.loadToHost(tx, member, id)).session),
    );
    if (!(await this.rooms.setSpeaker(roomOf(id), studentId, allowed))) throw notInRoom();
  }

  /** Who came and for how long, and the group's students at that time who did not. */
  async attendance(id: string): Promise<LiveAttendance> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const { session } = await this.load(tx, member, id);
      const times = {
        startedAt: session.liveStartedAt?.toISOString() ?? null,
        endedAt: session.liveEndedAt?.toISOString() ?? null,
      };
      if (!session.liveStartedAt) return { ...times, present: [], absent: [] };
      const visits = await this.repo.attendance(tx, id);
      const students = await this.repo.studentsDuring(tx, session);
      const byUser = new Map(students.filter((s) => s.userId).map((s) => [s.userId!, s]));
      const came = new Set(visits.map((v) => v.userId));
      const people = await this.accounts.findMany(tx, [...came]);
      const open = sessionState(session) === 'LIVE';
      const present = visits
        .map((v) => ({
          id: v.userId,
          name: byUser.get(v.userId)?.fullName ?? people.get(v.userId)?.fullName ?? '',
          minutes: Math.max(1, Math.round(v.seconds / 60)),
          firstJoinedAt: v.firstJoinedAt?.toISOString() ?? null,
          lastSeenAt: v.lastSeenAt?.toISOString() ?? null,
          inRoom: open && !!v.lastSeenAt && Date.now() - v.lastSeenAt.getTime() < IN_ROOM_MS,
          holds: byUser.get(v.userId)?.holds ?? false,
        }))
        .sort((a, b) => b.minutes - a.minutes || byName(a, b));
      const absent = students
        .filter((s) => !s.userId || !came.has(s.userId))
        .map((s): LiveAttendee => ({
          id: s.id,
          name: s.fullName,
          minutes: 0,
          firstJoinedAt: null,
          lastSeenAt: null,
          inRoom: false,
          holds: s.holds,
          ...(s.userId ? {} : { noAccount: true as const }),
        }))
        .sort(byName);
      return { ...times, present, absent };
    });
  }

  // ---- The student ----

  async page(slug: string, groupId: string): Promise<StudentGroupLive> {
    return this.asStudent(slug, groupId, async (tx, { group, centerName }) => {
      const now = new Date();
      const session = currentSession(await this.repo.current(tx, group.id), now);
      const state = session && sessionState(session, now);
      return {
        group: { id: group.id, name: group.name, mode: group.mode },
        center: { slug, name: centerName },
        teacherName: await this.nameOf(tx, session?.teacherUserId ?? group.teacherUserId),
        session:
          session && state
            ? {
                id: session.id,
                startsAt: session.startsAt.toISOString(),
                durationMinutes: sessionMinutes(session),
                state,
                canJoin: state === 'LIVE',
              }
            : null,
        now: now.toISOString(),
      };
    });
  }

  async studentTicket(slug: string, groupId: string, id: string): Promise<LiveTicket> {
    const userId = currentUserId();
    await this.limiter.hit(JOINS, userId);
    const name = await this.asStudent(slug, groupId, async (tx) => {
      await this.checkMayJoin(tx, groupId, id);
      return this.nameOf(tx, userId);
    });
    return this.rooms.ticket(roomOf(id), { identity: userId, name, host: false });
  }

  async setHand(slug: string, groupId: string, id: string, up: boolean): Promise<void> {
    const userId = currentUserId();
    await this.limiter.hit(HANDS, userId);
    await this.asStudent(slug, groupId, (tx) => this.checkMayJoin(tx, groupId, id));
    if (!(await this.rooms.setHand(roomOf(id), userId, up))) throw notInRoom();
  }

  // ---- Helpers ----

  /** Notes who is in an open session's room; it ends whether or not this works. */
  private async lastLook(member: ActingMember, id: string): Promise<void> {
    const { session } = await this.database.transaction((tx) => this.loadToHost(tx, member, id));
    if (!session.liveOpenedAt || session.liveEndedAt) return;
    try {
      const people = await this.rooms.people(roomOf(id));
      await this.database.transaction((tx) => noteRoom(tx, this.repo, session, people, new Date()));
    } catch (error) {
      this.logger.warn(`Could not note who is in group session ${id}: ${String(error)}`);
    }
  }

  /** A session of a group the member may see. */
  private async load(
    tx: Tx,
    member: ActingMember,
    id: string,
    lock = false,
  ): Promise<SessionOfGroup> {
    const found = await this.repo.find(tx, id, lock);
    if (!found || (!seesAll(member) && !teaches(member, found))) throw notFound();
    return found;
  }

  private async loadToHost(
    tx: Tx,
    member: ActingMember,
    id: string,
    lock = false,
  ): Promise<SessionOfGroup> {
    const found = await this.load(tx, member, id, lock);
    if (!mayHost(member, found)) throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    // A cancelled session is never opened (M5.7).
    if (found.session.cancelledAt) throw new AppError('SESSION_CANCELLED', HttpStatus.CONFLICT);
    return found;
  }

  private async checkMayJoin(tx: Tx, groupId: string, id: string): Promise<void> {
    const found = await this.repo.find(tx, id);
    if (found?.group.id !== groupId) throw notFound();
    checkOpen(found.session);
  }

  /** Runs `fn` in the center's scope, for a student with a place in this group. */
  private asStudent<T>(
    slug: string,
    groupId: string,
    fn: (tx: Tx, place: { group: StudyGroupRow; centerName: string }) => Promise<T>,
  ): Promise<T> {
    return this.enrollment.asStudent(async (tx, records) => {
      const owner = await this.repo.center(tx, slug);
      const record = owner && records.find((r) => r.workspaceId === owner.id);
      if (!record) throw notFound();
      await setWorkspaceScope(tx, owner.id);
      const group = await this.repo.placeIn(tx, record.id, groupId);
      if (!group || !meetsOnline(group.mode)) throw notFound();
      return fn(tx, { group, centerName: owner.name });
    });
  }

  private async nameOf(tx: Tx, userId: string): Promise<string> {
    return (await this.accounts.findMany(tx, [userId])).get(userId)?.fullName ?? '';
  }

  private async detail(
    tx: Tx,
    member: ActingMember,
    found: SessionOfGroup,
  ): Promise<GroupLiveDetail> {
    const { group, session } = found;
    const { from, until } = openWindow(session);
    return {
      id: session.id,
      group: { id: group.id, name: group.name, mode: group.mode },
      teacherName: await this.nameOf(tx, session.teacherUserId),
      startsAt: session.startsAt.toISOString(),
      durationMinutes: sessionMinutes(session),
      state: sessionState(session),
      startedAt: session.liveStartedAt?.toISOString() ?? null,
      endedAt: session.liveEndedAt?.toISOString() ?? null,
      opensAt: from.toISOString(),
      closesAt: until.toISOString(),
      canHost: mayHost(member, found),
      ready: this.rooms.ready,
    };
  }
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ar');

const teaches = (member: ActingMember, { group, session }: SessionOfGroup): boolean =>
  member.userId === group.teacherUserId || member.userId === session.teacherUserId;

const mayHost = (member: ActingMember, found: SessionOfGroup): boolean =>
  teaches(member, found) || member.permissions.includes('live.session.manage');

function checkMayOpen({ group, session }: SessionOfGroup): void {
  // One already open goes on, whatever became of its group.
  if (sessionState(session) === 'LIVE') return;
  if (group.archivedAt) throw new AppError('GROUP_ARCHIVED', HttpStatus.CONFLICT);
  if (!meetsOnline(group.mode)) throw notFound();
  const { from, until } = openWindow(session);
  const now = new Date();
  if (now < from) {
    throw new AppError('LIVE_TOO_EARLY', HttpStatus.CONFLICT, {
      extensions: { opensAt: from.toISOString() },
    });
  }
  if (now > until) throw new AppError('LIVE_TOO_LATE', HttpStatus.CONFLICT);
}

function checkOpen(session: GroupSessionRow): void {
  if (sessionState(session) !== 'LIVE') {
    throw new AppError('LIVE_NOT_OPEN', HttpStatus.CONFLICT);
  }
}

const notFound = () => new AppError('LIVE_NOT_FOUND', HttpStatus.NOT_FOUND);
const notInRoom = () => new AppError('LIVE_NOT_IN_ROOM', HttpStatus.CONFLICT);
