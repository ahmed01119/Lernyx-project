import { HttpStatus, Injectable } from '@nestjs/common';
import {
  BOOKING_DAYS,
  type bookingSchema,
  type BookingDecision,
  type CenterPlaces,
  type DeskBookings,
  FEW_PLACES,
  MAX_OPEN_BOOKINGS,
  type MyBookings,
  type PlaceStatus,
} from '@edu/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { PublicReadService } from '../../public-page/application/public-read.service.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { BookingRepository } from '../infrastructure/booking.repository.js';
import type { BookingRow, CenterStudentRow } from '../infrastructure/centers.schema.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { WaitlistRepository } from '../infrastructure/waitlist.repository.js';
import { center } from './center-member.js';
import { EnrollmentService } from './enrollment.service.js';
import { WaitlistEngine } from './waitlist-engine.js';
import { WaitlistService } from './waitlist.service.js';

type BookingInput = z.output<typeof bookingSchema>;

const DAY_MS = 86_400_000;
const closed = () => new AppError('BOOKINGS_CLOSED', HttpStatus.CONFLICT);
const missing = () => new AppError('BOOKING_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * Booking from a center's page (M5.5d, D106). A signed-in student asks for a place in a listed
 * group, or for its waitlist when it is full. A request holds no place: the desk confirms it (a
 * place under the usual rules, or the waitlist) or declines; the student may cancel; unanswered,
 * it ends after 7 days. The center works by phone: the account's confirmed phone, else the one
 * typed with the request; on confirmation the center's record for that phone joins the account.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BookingRepository,
    private readonly students: EnrollmentRepository,
    private readonly groups: GroupRepository,
    private readonly waitlistRepo: WaitlistRepository,
    private readonly enrollment: EnrollmentService,
    private readonly waitlist: WaitlistService,
    private readonly engine: WaitlistEngine,
    private readonly pages: PublicReadService,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
  ) {}

  // ---- The center's page ----

  /** How full each listed group is, as a badge: never the number itself. Not cached. */
  async places(slug: string): Promise<CenterPlaces> {
    const page = await this.pages.center(slug);
    const workspaceId = await this.centerId(slug);
    const ids = page.groups.map((g) => g.id);
    return this.database.transaction(
      async (tx) => {
        const now = new Date();
        const capacity = await this.repo.capacities(tx, ids);
        const enrolled = await this.students.activeCounts(tx, ids);
        const held = await this.waitlistRepo.heldCounts(tx, ids, now);
        const groups: Record<string, PlaceStatus> = {};
        for (const id of ids) {
          const free = (capacity.get(id) ?? 0) - (enrolled.get(id) ?? 0) - (held.get(id) ?? 0);
          groups[id] = free <= 0 ? 'FULL' : free <= FEW_PLACES ? 'FEW' : 'OPEN';
        }
        return { groups };
      },
      { workspaceId },
    );
  }

  // ---- The student ----

  async request(input: BookingInput): Promise<MyBookings> {
    const userId = currentUserId();
    const account = await this.database.transaction((tx) => this.accounts.find(tx, userId), {
      userId,
    });
    if (!account) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    const known = account.phone && account.phoneVerified ? account.phone : undefined;
    const phone = known ?? input.phone;
    if (!phone) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'phone', code: 'REQUIRED' }],
      });
    }
    // Only a group shown on the page, of a center that takes requests.
    const page = await this.pages.center(input.center);
    if (!page.acceptsBookings || !page.groups.some((g) => g.id === input.groupId)) throw closed();
    const workspaceId = await this.centerId(input.center);
    if (!shownOnPlatform(workspaceId)) throw closed();

    await this.database.transaction(
      async (tx) => {
        await this.groups.lockTimetable(tx, workspaceId);
        const group = await this.groups.find(tx, workspaceId, input.groupId);
        if (!group || group.archivedAt) throw closed();
        const record = await this.students.studentByPhone(tx, workspaceId, phone);
        if (record && (await this.students.activeFor(tx, group.id, record.id))) {
          throw new AppError('ALREADY_ENROLLED', HttpStatus.CONFLICT);
        }
        if (record && (await this.waitlistRepo.openFor(tx, group.id, record.id))) {
          throw new AppError('ALREADY_WAITING', HttpStatus.CONFLICT);
        }
        if (await this.repo.pendingFor(tx, group.id, userId)) {
          throw new AppError('ALREADY_REQUESTED', HttpStatus.CONFLICT);
        }
        if ((await this.repo.pendingCountOf(tx, workspaceId, userId)) >= MAX_OPEN_BOOKINGS) {
          throw new AppError('TOO_MANY_BOOKINGS', HttpStatus.CONFLICT, {
            extensions: { limit: MAX_OPEN_BOOKINGS },
          });
        }
        await this.engine.fill(tx, group);
        const free = await this.engine.free(tx, group);
        const booking = await this.repo.insert(tx, {
          workspaceId,
          groupId: group.id,
          userId,
          fullName: account.fullName,
          phone,
          kind: free > 0 ? 'PLACE' : 'WAITLIST',
          expiresAt: new Date(Date.now() + BOOKING_DAYS * DAY_MS),
        });
        await this.audit.record(tx, {
          action: 'centers.booking.request',
          entityType: 'group',
          entityId: group.id,
          after: { bookingId: booking.id, kind: booking.kind, group: group.name },
        });
        await this.notifier.notifyTeam(tx, workspaceId, 'centers.student.register', {
          kind: 'BOOKING_REQUESTED',
          params: { student: account.fullName, group: group.name },
          link: '/w/{slug}/bookings',
          dedupeKey: `booking:${booking.id}`,
        });
      },
      { workspaceId, userId },
    );
    return this.mine();
  }

  /** The student's open requests, across centers (on an own platform, that center's only). */
  async mine(): Promise<MyBookings> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        const account = await this.accounts.find(tx, userId);
        const phoneKnown = !!(account?.phone && account.phoneVerified);
        const own = (await this.repo.ownPending(tx, userId)).filter((b) =>
          shownOnPlatform(b.workspaceId),
        );
        if (!own.length) return { items: [], phoneKnown };
        const centers = await tx
          .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
          .from(workspaces)
          .where(inArray(workspaces.id, [...new Set(own.map((b) => b.workspaceId))]));
        const items: MyBookings['items'] = [];
        for (const c of centers) {
          // Groups belong to the center: read in its scope.
          await setWorkspaceScope(tx, c.id);
          const mine = own.filter((b) => b.workspaceId === c.id);
          const groups = await this.repo.groupsOf(
            tx,
            mine.map((b) => b.groupId),
          );
          for (const b of mine) {
            const g = groups.find((x) => x.id === b.groupId);
            if (!g) continue;
            items.push({
              id: b.id,
              kind: b.kind,
              center: { name: c.name, slug: c.slug },
              group: { id: g.id, name: g.name, mode: g.mode },
              createdAt: b.createdAt.toISOString(),
              expiresAt: b.expiresAt.toISOString(),
            });
          }
        }
        return { items: items.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), phoneKnown };
      },
      { userId },
    );
  }

  async cancel(id: string): Promise<MyBookings> {
    const userId = currentUserId();
    await this.database.transaction(
      async (tx) => {
        const own = (await this.repo.ownPending(tx, userId)).find((b) => b.id === id);
        if (!own) throw missing();
        await setWorkspaceScope(tx, own.workspaceId);
        await this.repo.decide(tx, own.id, 'CANCELLED', userId);
        await this.audit.record(tx, {
          action: 'centers.booking.cancel',
          entityType: 'group',
          entityId: own.groupId,
          before: { bookingId: own.id },
        });
      },
      { userId },
    );
    return this.mine();
  }

  // ---- The desk ----

  async list(): Promise<DeskBookings> {
    const member = center();
    return this.database.transaction((tx) => this.deskList(tx, member.workspaceId));
  }

  async waiting(): Promise<{ count: number }> {
    const member = center();
    return this.database.transaction(async (tx) => ({
      count: await this.repo.pendingCount(tx, member.workspaceId),
    }));
  }

  /**
   * Gives the student a place under the usual rules, or puts them on the group's waitlist. The
   * center's record for the request's phone joins the account when it has none.
   */
  async confirm(id: string, as: 'PLACE' | 'WAITLIST'): Promise<BookingDecision> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const booking = await this.open(tx, member.workspaceId, id);
      const group = await this.enrollment.openGroup(tx, member.workspaceId, booking.groupId);
      const student = await this.studentFor(tx, member.workspaceId, member.userId, booking);
      let clashes: BookingDecision['clashes'] = [];
      if (as === 'PLACE') {
        // An offer that ran out passes on before anyone takes a place.
        await this.engine.fill(tx, group);
        clashes = await this.enrollment.place(tx, member.userId, group, student.id);
      } else {
        await this.waitlist.addStudent(tx, member.userId, group, student.id);
      }
      await this.repo.decide(
        tx,
        booking.id,
        as === 'PLACE' ? 'CONFIRMED' : 'WAITLISTED',
        member.userId,
      );
      await this.audit.record(tx, {
        action: 'centers.booking.confirm',
        entityType: 'group',
        entityId: group.id,
        after: { bookingId: booking.id, as, studentId: student.id, group: group.name },
      });
      await this.notifier.notify(tx, [booking.userId], member.workspaceId, {
        kind: as === 'PLACE' ? 'BOOKING_CONFIRMED' : 'BOOKING_WAITLISTED',
        params: { group: group.name },
        link: '/learn',
        dedupeKey: `booking-answer:${booking.id}`,
      });
      return { ...(await this.deskList(tx, member.workspaceId)), clashes };
    });
  }

  async decline(id: string, reason: string | undefined): Promise<DeskBookings> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const booking = await this.open(tx, member.workspaceId, id);
      const group = await this.groups.find(tx, member.workspaceId, booking.groupId);
      await this.repo.decide(tx, booking.id, 'DECLINED', member.userId, reason ?? null);
      await this.audit.record(tx, {
        action: 'centers.booking.decline',
        entityType: 'group',
        entityId: booking.groupId,
        after: { bookingId: booking.id, ...(reason ? { reason } : {}) },
      });
      await this.notifier.notify(tx, [booking.userId], member.workspaceId, {
        kind: 'BOOKING_DECLINED',
        params: { group: group?.name ?? '', reason: reason ?? '' },
        link: '/learn',
        dedupeKey: `booking-answer:${booking.id}`,
      });
      return this.deskList(tx, member.workspaceId);
    });
  }

  // ---- Helpers ----

  private async deskList(tx: Tx, workspaceId: string): Promise<DeskBookings> {
    const rows = await this.repo.pending(tx, workspaceId);
    const ids = [...new Set(rows.map((r) => r.groupId))];
    const now = new Date();
    const enrolled = await this.students.activeCounts(tx, ids);
    const held = await this.waitlistRepo.heldCounts(tx, ids, now);
    const items: DeskBookings['items'] = [];
    for (const r of rows) {
      const record = await this.students.studentByPhone(tx, workspaceId, r.phone);
      let already: 'ENROLLED' | 'WAITING' | null = null;
      if (record && (await this.students.activeFor(tx, r.groupId, record.id))) already = 'ENROLLED';
      else if (record && (await this.waitlistRepo.openFor(tx, r.groupId, record.id))) {
        already = 'WAITING';
      }
      items.push({
        id: r.id,
        kind: r.kind,
        fullName: r.fullName,
        phone: r.phone,
        group: { id: r.groupId, name: r.groupName },
        free: Math.max(0, r.capacity - (enrolled.get(r.groupId) ?? 0) - (held.get(r.groupId) ?? 0)),
        already,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      });
    }
    return { items };
  }

  private async open(tx: Tx, workspaceId: string, id: string): Promise<BookingRow> {
    const booking = await this.repo.find(tx, workspaceId, id);
    if (!booking) throw missing();
    if (booking.status !== 'PENDING' || booking.expiresAt <= new Date()) {
      throw new AppError('BOOKING_ENDED', HttpStatus.CONFLICT);
    }
    return booking;
  }

  /** The center's record for the request's phone, joined to the account; a new one otherwise. */
  private async studentFor(
    tx: Tx,
    workspaceId: string,
    actorUserId: string,
    booking: BookingRow,
  ): Promise<CenterStudentRow> {
    const record = await this.students.studentByPhone(tx, workspaceId, booking.phone);
    if (record) {
      if (!record.userId) await this.students.linkStudent(tx, record.id, booking.userId);
      return record;
    }
    return this.students.insertStudent(tx, {
      workspaceId,
      fullName: booking.fullName,
      phone: booking.phone,
      userId: booking.userId,
      createdByUserId: actorUserId,
    });
  }

  private async centerId(slug: string): Promise<string> {
    const [row] = await this.database.transaction(
      (tx) =>
        tx
          .select({ id: workspaces.id })
          .from(workspaces)
          .where(
            and(
              eq(workspaces.slug, slug.toLowerCase()),
              eq(workspaces.status, 'ACTIVE'),
              eq(workspaces.type, 'CENTER'),
              isNull(workspaces.deletedAt),
            ),
          ),
      {},
    );
    if (!row) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    return row.id;
  }
}
