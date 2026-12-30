import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  isLessonReleased,
  LIVE_LIMITS,
  type LiveAttendance,
  type LiveAttendee,
  type LiveDetail,
  liveOpensAt,
  type liveSettingsSchema,
  liveState,
  type LiveTicket,
  type StudentLive,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { type ExamItem, OutlineItems } from '../../content/application/outline-items.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { LiveRepository } from '../infrastructure/live.repository.js';
import type { LiveRow } from '../infrastructure/live.schema.js';
import { LiveRegister } from './live-register.js';
import { LIVE_ROOMS, type LiveRooms, previewIdentity, roomOf } from './live-rooms.port.js';
import { RecordingKeeper } from './recording-keeper.js';

type LiveSettings = z.output<typeof liveSettingsSchema>;

const JOINS: RateLimit = { name: 'live-join-user', limit: 20, windowSeconds: 60 };
const HANDS: RateLimit = { name: 'live-hand-user', limit: 20, windowSeconds: 60 };
/** Seen this recently is still in the room: the worker looks every minute. */
const IN_ROOM_MS = 150_000;
/** A class may be set for a moment ago: the form was open while the clock moved. */
const PAST_SLACK_MS = 5 * 60_000;

interface Loaded {
  found: ExamItem;
  live: LiveRow;
}

interface Scope {
  workspace: { id: string; name: string; slug: string };
  userId: string;
  staff: boolean;
}

/**
 * Live classes in courses (M7.1, D108). The teacher's team sets the time, opens the class in the
 * platform's own room, lets students speak and ends it. A student joins while it is open, if they
 * hold the course or the class is free. The room itself is the meeting server's (LIVE_ROOMS); the
 * class counts as open by its own times here, so an ended class lets nobody new in even if that
 * server is out of reach. Permissions of the team are checked by the controller.
 */
@Injectable()
export class LiveService {
  private readonly logger = new Logger(LiveService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: LiveRepository,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly limiter: RateLimiter,
    private readonly notifier: Notifier,
    private readonly register: LiveRegister,
    private readonly recordings: RecordingKeeper,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  // ---- The teacher's team ----

  async get(id: string): Promise<LiveDetail> {
    return this.database.transaction(async (tx) => this.detail(tx, await this.load(tx, id)));
  }

  async updateSettings(id: string, input: LiveSettings): Promise<LiveDetail> {
    return this.database.transaction(async (tx) => {
      const { found, live } = await this.load(tx, id, true);
      if (live.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: live.version },
        });
      }
      const startsAt = input.startsAt ? new Date(input.startsAt) : null;
      if (startsAt?.getTime() !== live.startsAt?.getTime()) {
        if (live.openedAt) throw new AppError('LIVE_TIME_LOCKED', HttpStatus.CONFLICT);
        checkTime(startsAt);
      }
      const item = await this.items.retitle(tx, found.item, {
        title: input.title,
        description: input.description || null,
      });
      const updated = await this.repo.update(tx, id, {
        startsAt,
        durationMinutes: input.durationMinutes,
        ...(input.record === undefined ? {} : { record: input.record }),
        // A new time is reminded of again (M7.2).
        ...(startsAt?.getTime() !== live.startsAt?.getTime() ? { remindedAt: null } : {}),
        version: live.version + 1,
      });
      await this.items.touch(tx, found.course.id);
      await this.audit.record(tx, {
        action: 'live.class.settings',
        entityType: 'live_class',
        entityId: id,
        before: settingsOf(live),
        after: settingsOf(updated),
      });
      return this.detail(tx, { found: { ...found, item }, live: updated });
    });
  }

  /** Opens the class, or opens it again after it was ended. */
  async start(id: string): Promise<LiveDetail> {
    const open = await this.database.transaction(async (tx) => {
      const before = await this.load(tx, id);
      checkMayOpen(before.live);
      return liveState(before.live) === 'LIVE' ? this.detail(tx, before) : null;
    });
    if (open) return open;
    // The room first, outside a transaction: a class never shows as open without its room.
    await this.rooms.open(roomOf(id));
    return this.database.transaction(async (tx) => {
      const { found, live } = await this.load(tx, id, true);
      checkMayOpen(live);
      // A colleague opened it meanwhile.
      if (liveState(live) === 'LIVE') return this.detail(tx, { found, live });
      const now = new Date();
      const updated = await this.repo.update(tx, id, {
        startedAt: live.startedAt ?? now,
        openedAt: now,
        endedAt: null,
        version: live.version + 1,
      });
      await this.audit.record(tx, {
        action: 'live.class.start',
        entityType: 'live_class',
        entityId: id,
        after: { again: !!live.startedAt },
      });
      // Told once: a class opened again after a mistake does not call everyone back.
      if (!live.startedAt && isLessonReleased(found.course, found.item)) {
        const courseId = found.course.id;
        const holders = await this.holdings.courseHolders(tx, [courseId]);
        await this.notifier.notify(tx, holders.get(courseId) ?? [], live.workspaceId, {
          kind: 'LIVE_STARTED',
          params: { title: found.item.title, course: found.course.title },
          link: `/t/{slug}/c/${courseId}/live/${id}`,
        });
      }
      return this.detail(tx, { found, live: updated });
    });
  }

  /** Ends the class for everyone. */
  async end(id: string): Promise<LiveDetail> {
    // Who is there at the last moment (M7.2), before the room closes.
    await this.lastLook(id);
    const ended = await this.database.transaction(async (tx) => {
      const { found, live } = await this.load(tx, id, true);
      if (!live.openedAt || live.endedAt) return this.detail(tx, { found, live });
      const updated = await this.repo.update(tx, id, {
        endedAt: new Date(),
        version: live.version + 1,
      });
      await this.audit.record(tx, {
        action: 'live.class.end',
        entityType: 'live_class',
        entityId: id,
      });
      return this.detail(tx, { found, live: updated });
    });
    // The class is over either way: open pages see that and leave the room by themselves.
    await this.rooms.close(roomOf(id)).catch((error: unknown) => {
      this.logger.warn(`Could not close the room of class ${id}: ${String(error)}`);
    });
    return ended;
  }

  /** A host's seat in an open class. */
  async hostTicket(id: string): Promise<LiveTicket> {
    const { userId } = actingMember();
    await this.limiter.hit(JOINS, userId);
    const name = await this.database.transaction(async (tx) => {
      checkOpen((await this.load(tx, id)).live);
      return this.nameOf(tx, userId);
    });
    return this.rooms.ticket(roomOf(id), { identity: userId, name, host: true });
  }

  /** Lets a student in the room speak, or stops them. */
  async setSpeaker(id: string, studentId: string, allowed: boolean): Promise<void> {
    await this.database.transaction(async (tx) => checkOpen((await this.load(tx, id)).live));
    if (!(await this.rooms.setSpeaker(roomOf(id), studentId, allowed))) throw notInRoom();
  }

  /** Who came and for how long, and the course's students who did not (M7.2). */
  async attendance(id: string): Promise<LiveAttendance> {
    return this.database.transaction(async (tx) => {
      const { found, live } = await this.load(tx, id);
      const times = {
        startedAt: live.startedAt?.toISOString() ?? null,
        endedAt: live.endedAt?.toISOString() ?? null,
      };
      if (!live.startedAt) return { ...times, present: [], absent: [] };
      const visits = await this.repo.attendance(tx, id);
      const courseId = found.course.id;
      const holders = new Set((await this.holdings.courseHolders(tx, [courseId])).get(courseId));
      const came = new Set(visits.map((v) => v.userId));
      const missing = [...holders].filter((h) => !came.has(h));
      const people = await this.accounts.findMany(tx, [...came, ...missing]);
      const name = (userId: string) => people.get(userId)?.fullName ?? '';
      const open = liveState(live) === 'LIVE';
      const present = visits
        .map((v) => ({
          id: v.userId,
          name: name(v.userId),
          minutes: Math.max(1, Math.round(v.seconds / 60)),
          firstJoinedAt: v.firstJoinedAt?.toISOString() ?? null,
          lastSeenAt: v.lastSeenAt?.toISOString() ?? null,
          inRoom: open && !!v.lastSeenAt && Date.now() - v.lastSeenAt.getTime() < IN_ROOM_MS,
          holds: holders.has(v.userId),
        }))
        .sort((a, b) => b.minutes - a.minutes || byName(a, b));
      const absent = missing
        .map((userId) => ({
          id: userId,
          name: name(userId),
          minutes: 0,
          firstJoinedAt: null,
          lastSeenAt: null,
          inRoom: false,
          holds: true,
        }))
        .sort(byName);
      return { ...times, present, absent };
    });
  }

  // ---- The student ----

  async page(slug: string, id: string): Promise<StudentLive> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { found, live, locked } = await this.loadForStudent(tx, scope, id);
      const state = liveState(live);
      return {
        id,
        title: found.item.title,
        description: found.item.description ?? '',
        unitTitle: found.unitTitle,
        course: { id: found.course.id, title: found.course.title },
        teacher: { slug: scope.workspace.slug, name: scope.workspace.name },
        startsAt: live.startsAt?.toISOString() ?? null,
        durationMinutes: live.durationMinutes,
        state,
        endedAt: live.endedAt?.toISOString() ?? null,
        locked,
        preview: scope.staff,
        canJoin: state === 'LIVE' && !locked,
        record: live.record,
        now: new Date().toISOString(),
      };
    });
  }

  /** A listener's seat in an open class. The team may listen in too, beside a host's seat. */
  async studentTicket(slug: string, id: string): Promise<LiveTicket> {
    const scope = await this.scope(slug);
    await this.limiter.hit(JOINS, scope.userId);
    const name = await this.inScope(scope, async (tx) => {
      await this.checkMayJoin(tx, scope, id);
      return this.nameOf(tx, scope.userId);
    });
    const identity = scope.staff ? previewIdentity(scope.userId) : scope.userId;
    return this.rooms.ticket(roomOf(id), { identity, name, host: false });
  }

  async setHand(slug: string, id: string, up: boolean): Promise<void> {
    const scope = await this.scope(slug);
    await this.limiter.hit(HANDS, scope.userId);
    await this.inScope(scope, (tx) => this.checkMayJoin(tx, scope, id));
    if (scope.staff || !(await this.rooms.setHand(roomOf(id), scope.userId, up))) {
      throw notInRoom();
    }
  }

  // ---- Helpers ----

  /** Notes who is in an open class's room; the class ends whether or not this works. */
  private async lastLook(id: string): Promise<void> {
    const live = await this.database.transaction(async (tx) => (await this.load(tx, id)).live);
    if (!live.openedAt || live.endedAt) return;
    try {
      const people = await this.rooms.people(roomOf(id));
      await this.database.transaction((tx) => this.register.note(tx, live, people, new Date()));
    } catch (error) {
      this.logger.warn(`Could not note who is in class ${id}: ${String(error)}`);
    }
  }

  private async load(tx: Tx, id: string, lock = false): Promise<Loaded> {
    const found = await this.items.live(tx, id, lock);
    const live = found && (await this.repo.find(tx, id));
    if (!found || !live) throw notFound();
    return { found, live };
  }

  /** The class as students may see it: released and with a time. Otherwise it does not exist. */
  private async loadForStudent(
    tx: Tx,
    scope: Scope,
    id: string,
  ): Promise<Loaded & { locked: boolean }> {
    const { found, live } = await this.load(tx, id);
    if (scope.staff) return { found, live, locked: false };
    if (!live.startsAt || !isLessonReleased(found.course, found.item)) throw notFound();
    const holds = await this.holdings.holding(tx, scope.userId, {
      kind: 'COURSE',
      id: found.course.id,
    });
    return { found, live, locked: !holds && !found.item.isFreePreview };
  }

  private async checkMayJoin(tx: Tx, scope: Scope, id: string): Promise<void> {
    const { live, locked } = await this.loadForStudent(tx, scope, id);
    if (locked) throw new AppError('LIVE_LOCKED', HttpStatus.FORBIDDEN);
    checkOpen(live);
  }

  private async scope(slug: string): Promise<Scope> {
    const userId = currentUserId();
    const workspace = await this.database.transaction((tx) => this.items.workspace(tx, slug), {});
    if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const access = await this.access.resolve(workspace.id, userId);
    return { workspace, userId, staff: !!access?.permissions.includes('content.course.view') };
  }

  private inScope<T>(scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, { workspaceId: scope.workspace.id, userId: scope.userId });
  }

  private async nameOf(tx: Tx, userId: string): Promise<string> {
    return (await this.accounts.findMany(tx, [userId])).get(userId)?.fullName ?? '';
  }

  private async detail(tx: Tx, { found, live }: Loaded): Promise<LiveDetail> {
    const startsAt = live.startsAt?.toISOString() ?? null;
    const state = liveState(live);
    return {
      id: live.lessonId,
      courseId: found.course.id,
      courseTitle: found.course.title,
      unitTitle: found.unitTitle,
      item: this.items.outline(found.item, null, undefined, {
        startsAt,
        durationMinutes: live.durationMinutes,
        state,
      }),
      description: found.item.description ?? '',
      startsAt,
      durationMinutes: live.durationMinutes,
      state,
      startedAt: live.startedAt?.toISOString() ?? null,
      endedAt: live.endedAt?.toISOString() ?? null,
      opensAt: live.startsAt && liveOpensAt(live.startsAt).toISOString(),
      timeLocked: live.openedAt !== null,
      version: live.version,
      ready: this.rooms.ready,
      record: live.record,
      recording: await this.recordings.info(tx, live),
      recordingNow: (await this.repo.openRecordings(tx, live.lessonId, 1)).length > 0,
    };
  }
}

const byName = (a: LiveAttendee, b: LiveAttendee) => a.name.localeCompare(b.name, 'ar');

function checkTime(startsAt: Date | null): void {
  if (!startsAt) return;
  const now = Date.now();
  if (
    startsAt.getTime() < now - PAST_SLACK_MS ||
    startsAt.getTime() > now + LIVE_LIMITS.maxDaysAhead * 86_400_000
  ) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field: 'startsAt', code: 'INVALID' }],
    });
  }
}

function checkMayOpen(live: LiveRow): void {
  if (!live.startsAt) throw new AppError('LIVE_NO_TIME', HttpStatus.CONFLICT);
  const opensAt = liveOpensAt(live.startsAt);
  if (new Date() < opensAt) {
    throw new AppError('LIVE_TOO_EARLY', HttpStatus.CONFLICT, {
      extensions: { opensAt: opensAt.toISOString() },
    });
  }
}

function checkOpen(live: LiveRow): void {
  if (liveState(live) !== 'LIVE') throw new AppError('LIVE_NOT_OPEN', HttpStatus.CONFLICT);
}

const notFound = () => new AppError('LIVE_NOT_FOUND', HttpStatus.NOT_FOUND);
const notInRoom = () => new AppError('LIVE_NOT_IN_ROOM', HttpStatus.CONFLICT);

function settingsOf(live: LiveRow) {
  return {
    startsAt: live.startsAt?.toISOString() ?? null,
    durationMinutes: live.durationMinutes,
    record: live.record,
  };
}
