import { HttpStatus, Injectable } from '@nestjs/common';
import {
  COMPLAINT_LIMITS,
  type ComplaintDetail,
  type ComplaintPlace,
  type ComplaintQueuePage,
  type complaintQueueSchema,
  type ComplaintSummary,
  type FileLink,
  HELP_PAGE_SIZE,
  type MakeComplaint,
  type NotificationKind,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setUserScope, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { FamilyLookup } from '../../family/application/family-lookup.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { mayEscalate } from '../domain/complaint.js';
import { previewOf, readHelpPicture, statusAfter } from '../domain/help.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';
import { HelpView } from './help-view.js';

const NEW_ONES: RateLimit = { name: 'complaint-new', limit: 5, windowSeconds: 3600 };
const MESSAGES: RateLimit = { name: 'complaint-message', limit: 30, windowSeconds: 600 };

const MINE_LIMIT = 100;
/** Holdings read to find a student's teachers; nobody holds this many. */
const HOLDINGS_MAX = 500;

interface Place extends ComplaintPlace {
  workspaceId: string;
}

/** Who reads or writes: the sender, the workspace's team, or Lernova. */
type Side = 'sender' | 'team' | 'platform';

/**
 * Complaints (M6.4, D107), all sides. A student complains to a teacher or center that gave them
 * something, a parent to one that gave their child something. The team's side needs
 * `support.complaint.manage`; one about the team itself reaches the owner alone. The child is
 * never shown what a parent sent about them: the row belongs to its sender (`student_user_id`).
 * One left unsettled the sender may take to Lernova (M6.4b), which sees no other.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TicketRepository,
    private readonly pictures: HelpPictureStore,
    private readonly view: HelpView,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly family: FamilyLookup,
    private readonly accounts: AccountDirectory,
    private readonly access: WorkspaceAccessService,
    private readonly team: WorkspaceTeam,
    private readonly audit: AuditLogWriter,
    private readonly limiter: RateLimiter,
    private readonly notifier: Notifier,
  ) {}

  // ---- The sender's side

  async places(): Promise<ComplaintPlace[]> {
    const places = await this.findPlaces(currentUserId());
    return places.map(({ slug, name, child }) => ({ slug, name, child }));
  }

  async make(input: MakeComplaint, upload?: Uint8Array): Promise<ComplaintDetail> {
    const userId = currentUserId();
    const childId = input.childId ?? null;
    const place = (await this.findPlaces(userId)).find(
      (p) => p.slug === input.slug && (p.child?.id ?? null) === childId,
    );
    if (!place) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    await this.limiter.hit(NEW_ONES, userId);
    const { workspaceId } = place;
    return this.withPicture(upload, (keep) =>
      this.database.transaction(
        async (tx) => {
          await this.repo.lockStudent(tx, workspaceId, userId);
          const open = await this.repo.openOf(tx, workspaceId, userId, 'COMPLAINT');
          if (open >= COMPLAINT_LIMITS.open) {
            throw new AppError('COMPLAINT_OPEN_LIMIT', HttpStatus.CONFLICT, {
              extensions: { limit: COMPLAINT_LIMITS.open },
            });
          }
          const row = await this.repo.insert(tx, {
            workspaceId,
            type: 'COMPLAINT',
            studentUserId: userId,
            childUserId: childId,
            topic: input.topic,
          });
          await this.addMessage(
            tx,
            row,
            userId,
            'sender',
            input.body,
            await keep(tx, workspaceId, userId),
          );
          await this.tellTeam(tx, row);
          return this.detailOf(tx, row, 'sender');
        },
        { workspaceId, userId },
      ),
    );
  }

  /** The person's complaints to everyone, newest activity first. */
  async mine(): Promise<ComplaintSummary[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) =>
        this.summaries(
          tx,
          await this.repo.ofStudent(tx, userId, MINE_LIMIT, 'COMPLAINT'),
          'sender',
        ),
      { userId },
    );
  }

  async detail(id: string): Promise<ComplaintDetail> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => this.detailOf(tx, this.own(await this.repo.find(tx, id), userId), 'sender'),
      { userId },
    );
  }

  async reply(id: string, body: string, upload?: Uint8Array): Promise<ComplaintDetail> {
    const userId = currentUserId();
    await this.limiter.hit(MESSAGES, userId);
    const workspaceId = await this.workspaceOf(id, userId);
    return this.withPicture(upload, (keep) =>
      this.database.transaction(
        async (tx) => {
          const row = this.own(await this.repo.lock(tx, id), userId);
          const updated = await this.answer(tx, row, userId, 'sender', body, keep);
          await this.tellTeam(tx, row);
          return this.detailOf(tx, updated, 'sender');
        },
        { workspaceId, userId },
      ),
    );
  }

  /** The sender closes it: it was settled, or no longer matters. */
  async close(id: string): Promise<ComplaintDetail> {
    const userId = currentUserId();
    const workspaceId = await this.workspaceOf(id, userId);
    return this.database.transaction(
      async (tx) => {
        const row = this.own(await this.repo.lock(tx, id), userId);
        return this.detailOf(tx, await this.shut(tx, row, userId), 'sender');
      },
      { workspaceId, userId },
    );
  }

  /** Takes it to Lernova, saying why (M6.4b); a closed one opens again. */
  async escalate(id: string, body: string, upload?: Uint8Array): Promise<ComplaintDetail> {
    const userId = currentUserId();
    await this.limiter.hit(MESSAGES, userId);
    const workspaceId = await this.workspaceOf(id, userId);
    return this.withPicture(upload, (keep) =>
      this.database.transaction(
        async (tx) => {
          const row = this.own(await this.repo.lock(tx, id), userId);
          const now = new Date();
          if (!mayEscalate(row, await this.repo.messages(tx, id, 0, false), now)) {
            throw new AppError('COMPLAINT_NOT_ESCALATABLE', HttpStatus.CONFLICT);
          }
          await this.addMessage(
            tx,
            row,
            userId,
            'sender',
            body,
            await keep(tx, workspaceId, userId),
          );
          const updated = await this.repo.update(tx, id, {
            status: 'NEW',
            escalatedAt: now,
            messageCount: row.messageCount + 1,
            lastAt: now,
            closedAt: null,
            closedByUserId: null,
            closedByTimer: false,
            version: row.version + 1,
          });
          await this.record(tx, 'support.complaint.escalate', row);
          await this.tellTeam(tx, row, 'COMPLAINT_ESCALATED');
          return this.detailOf(tx, updated, 'sender');
        },
        { workspaceId, userId },
      ),
    );
  }

  async picture(id: string, messageId: string): Promise<FileLink> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        this.own(await this.repo.find(tx, id), userId);
        return this.pictureOf(tx, id, messageId);
      },
      { userId },
    );
  }

  // ---- The team's side, in the workspace route's scope

  async queue(query: z.output<typeof complaintQueueSchema>): Promise<ComplaintQueuePage> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.complaints(
        tx,
        { workspaceId, status: query.status, aboutTeam: isOwner() },
        { limit: HELP_PAGE_SIZE, offset: (query.page - 1) * HELP_PAGE_SIZE },
      );
      return {
        data: await this.summaries(tx, rows, 'team'),
        total,
        page: query.page,
        pageSize: HELP_PAGE_SIZE,
      };
    });
  }

  async teamDetail(id: string): Promise<ComplaintDetail> {
    return this.database.transaction(async (tx) =>
      this.detailOf(tx, this.ofTeam(await this.repo.find(tx, id)), 'team'),
    );
  }

  async teamReply(id: string, body: string, upload?: Uint8Array): Promise<ComplaintDetail> {
    const { userId } = actingMember();
    await this.limiter.hit(MESSAGES, userId);
    return this.withPicture(upload, (keep) =>
      this.database.transaction(async (tx) => {
        const row = this.ofTeam(await this.repo.lock(tx, id));
        const updated = await this.answer(tx, row, userId, 'team', body, keep);
        await this.record(tx, 'support.complaint.reply', row);
        await this.tellSender(tx, row, 'COMPLAINT_REPLIED');
        return this.detailOf(tx, updated, 'team');
      }),
    );
  }

  /** The sender is told, as they may not agree that it is settled. */
  async teamClose(id: string): Promise<ComplaintDetail> {
    const { userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const row = this.ofTeam(await this.repo.lock(tx, id));
      if (row.escalatedAt && row.status !== 'CLOSED') {
        throw new AppError('COMPLAINT_WITH_PLATFORM', HttpStatus.CONFLICT);
      }
      if (row.status !== 'CLOSED') {
        await this.record(tx, 'support.complaint.close', row);
        await this.tellSender(tx, row, 'COMPLAINT_CLOSED');
      }
      return this.detailOf(tx, await this.shut(tx, row, userId), 'team');
    });
  }

  async teamPicture(id: string, messageId: string): Promise<FileLink> {
    return this.database.transaction(async (tx) => {
      this.ofTeam(await this.repo.find(tx, id));
      return this.pictureOf(tx, id, messageId);
    });
  }

  // ---- Lernova's side (M6.4b): the Super Admin, for complaints taken to it only

  async platformQueue(query: z.output<typeof complaintQueueSchema>): Promise<ComplaintQueuePage> {
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.complaints(
        tx,
        { status: query.status, escalated: true },
        { limit: HELP_PAGE_SIZE, offset: (query.page - 1) * HELP_PAGE_SIZE },
      );
      return {
        data: await this.summaries(tx, rows, 'platform'),
        total,
        page: query.page,
        pageSize: HELP_PAGE_SIZE,
      };
    });
  }

  /** Complaints waiting for Lernova, for the menu. */
  async platformWaiting(): Promise<number> {
    return this.database.transaction(
      async (tx) =>
        (
          await this.repo.complaints(
            tx,
            { status: 'NEW', escalated: true },
            { limit: 1, offset: 0 },
          )
        ).total,
    );
  }

  async platformDetail(id: string): Promise<ComplaintDetail> {
    return this.database.transaction(async (tx) =>
      this.detailOf(tx, this.ofPlatform(await this.repo.find(tx, id)), 'platform'),
    );
  }

  async platformReply(id: string, body: string, upload?: Uint8Array): Promise<ComplaintDetail> {
    const userId = currentUserId();
    await this.limiter.hit(MESSAGES, userId);
    const scope = await this.platformScope(id);
    return this.withPicture(upload, (keep) =>
      this.database.transaction(async (tx) => {
        const row = this.ofPlatform(await this.repo.lock(tx, id));
        const updated = await this.answer(tx, row, userId, 'platform', body, keep);
        await this.record(tx, 'support.complaint.platform_reply', row);
        await this.tellBoth(tx, row, 'COMPLAINT_PLATFORM_REPLIED');
        return this.detailOf(tx, updated, 'platform');
      }, scope),
    );
  }

  /** Final: it cannot come back to Lernova. */
  async platformClose(id: string): Promise<ComplaintDetail> {
    const userId = currentUserId();
    const scope = await this.platformScope(id);
    return this.database.transaction(async (tx) => {
      const row = this.ofPlatform(await this.repo.lock(tx, id));
      if (row.status !== 'CLOSED') {
        await this.record(tx, 'support.complaint.platform_close', row);
        await this.tellBoth(tx, row, 'COMPLAINT_PLATFORM_CLOSED');
      }
      return this.detailOf(tx, await this.shut(tx, row, userId), 'platform');
    }, scope);
  }

  async platformPicture(id: string, messageId: string): Promise<FileLink> {
    return this.database.transaction(async (tx) => {
      this.ofPlatform(await this.repo.find(tx, id));
      return this.pictureOf(tx, id, messageId);
    });
  }

  // ---- Helpers

  /**
   * The complaint's workspace, for changing it there: in the platform scope the team would be
   * everyone's, and all of them would be told.
   */
  private async platformScope(id: string): Promise<{ workspaceId: string; userId: string }> {
    const row = await this.database.transaction(async (tx) =>
      this.ofPlatform(await this.repo.find(tx, id)),
    );
    return { workspaceId: row.workspaceId, userId: currentUserId() };
  }

  private ofPlatform(row: TicketRow | undefined): TicketRow {
    if (row?.type !== 'COMPLAINT' || !row.escalatedAt) throw notFound();
    return row;
  }

  private async tellBoth(
    tx: Tx,
    row: TicketRow,
    kind: 'COMPLAINT_PLATFORM_REPLIED' | 'COMPLAINT_PLATFORM_CLOSED',
  ): Promise<void> {
    await this.tellSender(tx, row, kind);
    await this.tellTeam(tx, row, kind);
  }

  /** Active teachers and centers that gave this person, or a child they follow, a course or book. */
  private async findPlaces(userId: string): Promise<Place[]> {
    const places = await this.database.transaction(
      async (tx) => {
        const children = await this.family.childrenOf(tx, userId);
        const found: Place[] = [];
        for (const child of [null, ...children]) {
          // What a child holds is theirs: read in their scope.
          if (child) await setUserScope(tx, child.id);
          const held = await this.holdings.everythingOf(tx, child?.id ?? userId, HOLDINGS_MAX);
          for (const workspaceId of new Set(held.map((h) => h.workspaceId))) {
            const w = await this.items.workspaceById(tx, workspaceId);
            if (w?.status !== 'ACTIVE') continue;
            found.push({ workspaceId, slug: w.slug, name: w.name, child });
          }
        }
        return found;
      },
      { userId },
    );
    // The team does not complain to its own teacher.
    const teams = new Set<string>();
    for (const id of new Set(places.map((p) => p.workspaceId))) {
      if (await this.access.resolve(id, userId)) teams.add(id);
    }
    return places.filter((p) => !teams.has(p.workspaceId));
  }

  private workspaceOf(id: string, userId: string): Promise<string> {
    return this.database.transaction(
      async (tx) => this.own(await this.repo.find(tx, id), userId).workspaceId,
      { userId },
    );
  }

  private own(row: TicketRow | undefined, userId: string): TicketRow {
    if (row?.type !== 'COMPLAINT' || row.studentUserId !== userId) throw notFound();
    return row;
  }

  private ofTeam(row: TicketRow | undefined): TicketRow {
    if (row?.type !== 'COMPLAINT' || row.workspaceId !== actingMember().workspaceId) {
      throw notFound();
    }
    if (row.topic === 'STAFF' && !isOwner()) throw notFound();
    return row;
  }

  /**
   * Adds a message and turns the complaint to the other side; once with Lernova, to it after
   * either side's message and from it after its own.
   */
  private async answer(
    tx: Tx,
    row: TicketRow,
    authorId: string,
    from: Side,
    body: string,
    keep: Keep,
  ): Promise<TicketRow> {
    const status = statusAfter(row.status, from === (row.escalatedAt ? 'platform' : 'team'));
    if (!status) throw new AppError('COMPLAINT_CLOSED', HttpStatus.CONFLICT);
    await this.addMessage(tx, row, authorId, from, body, await keep(tx, row.workspaceId, authorId));
    const now = new Date();
    return this.repo.update(tx, row.id, {
      status,
      messageCount: row.messageCount + 1,
      lastAt: now,
      ...(from === 'team' ? { answeredAt: now } : {}),
      version: row.version + 1,
    });
  }

  private async addMessage(
    tx: Tx,
    row: TicketRow,
    authorUserId: string,
    from: Side,
    body: string,
    picture: { ref: string; bytes: number } | null,
  ): Promise<void> {
    await this.repo.addMessage(tx, {
      workspaceId: row.workspaceId,
      ticketId: row.id,
      studentUserId: row.studentUserId,
      authorUserId,
      fromTeam: from === 'team',
      fromPlatform: from === 'platform',
      body,
      pictureRef: picture?.ref ?? null,
      pictureBytes: picture?.bytes ?? null,
    });
  }

  private async shut(tx: Tx, row: TicketRow, userId: string): Promise<TicketRow> {
    if (row.status === 'CLOSED') return row;
    return this.repo.update(tx, row.id, {
      status: 'CLOSED',
      closedAt: new Date(),
      closedByUserId: userId,
      version: row.version + 1,
    });
  }

  /** Reads the picture first; its stored copy goes again when the work after it fails. */
  private async withPicture<T>(
    upload: Uint8Array | undefined,
    work: (keep: Keep) => Promise<T>,
  ): Promise<T> {
    const picture = upload ? await readHelpPicture(upload) : undefined;
    if (picture === null) {
      throw new AppError('HELP_PICTURE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    let ref: string | undefined;
    try {
      return await work(async (tx, workspaceId, userId) => {
        if (!picture) return null;
        ref = await this.pictures.write(tx, workspaceId, userId, picture);
        return { ref, bytes: picture.length };
      });
    } catch (error) {
      if (ref) await this.pictures.remove([ref]);
      throw error;
    }
  }

  private async pictureOf(tx: Tx, id: string, messageId: string): Promise<FileLink> {
    const message = await this.repo.message(tx, messageId);
    if (!message || message.ticketId !== id || !message.pictureRef) throw notFound();
    return { url: await this.pictures.url(message.pictureRef, message.pictureBytes ?? 0) };
  }

  private async tellTeam(
    tx: Tx,
    row: TicketRow,
    kind: ComplaintNotice = 'COMPLAINT_WAITING',
  ): Promise<void> {
    const holders = await this.team.holders(tx, 'support.complaint.manage');
    await this.notifier.notify(
      tx,
      holders.filter((m) => m.isOwner || row.topic !== 'STAFF').map((m) => m.userId),
      row.workspaceId,
      {
        kind,
        link: `/w/{slug}/complaints/${row.id}`,
        groupKey: `${kind}:${row.id}`,
      },
    );
  }

  private tellSender(tx: Tx, row: TicketRow, kind: ComplaintNotice): Promise<void> {
    // A parent's area is /family; a student's is /learn.
    const area = row.childUserId ? 'family' : 'learn';
    return this.notifier.notify(tx, [row.studentUserId], row.workspaceId, {
      kind,
      link: `/${area}/complaints/${row.id}`,
      groupKey: `${kind}:${row.id}`,
    });
  }

  private record(tx: Tx, action: string, row: TicketRow): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'ticket', entityId: row.id });
  }

  private async detailOf(tx: Tx, row: TicketRow, side: Side): Promise<ComplaintDetail> {
    const [summary] = await this.summaries(tx, [row], side);
    const thread = await this.view.thread(tx, row.id, 0, side !== 'sender');
    return {
      ...summary,
      // Lernova answers in its own name.
      thread: thread.map((m) => (m.fromPlatform && side !== 'platform' ? { ...m, author: '' } : m)),
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByTimer: row.closedByTimer,
      canEscalate:
        side === 'sender' &&
        mayEscalate(
          row,
          thread.map((m) => ({ fromTeam: m.fromTeam, createdAt: new Date(m.at) })),
          new Date(),
        ),
    };
  }

  private async summaries(tx: Tx, rows: TicketRow[], side: Side): Promise<ComplaintSummary[]> {
    const firsts = await this.repo.firstMessages(
      tx,
      rows.map((r) => r.id),
    );
    const people = rows.flatMap((r) => [r.studentUserId, r.childUserId]);
    const names = await this.accounts.findMany(tx, [
      ...new Set(people.filter((id): id is string => !!id)),
    ]);
    const workspaces = new Map<string, { slug: string; name: string }>();
    for (const id of new Set(rows.map((r) => r.workspaceId))) {
      const w = await this.items.workspaceById(tx, id);
      workspaces.set(id, { slug: w?.slug ?? '', name: w?.name ?? '' });
    }
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      topic: r.topic!,
      preview: previewOf(firsts.get(r.id)?.body ?? ''),
      workspace: workspaces.get(r.workspaceId)!,
      sender: side === 'sender' ? null : (names.get(r.studentUserId)?.fullName ?? ''),
      child: r.childUserId ? (names.get(r.childUserId)?.fullName ?? '') : null,
      escalated: !!r.escalatedAt,
      messages: r.messageCount,
      lastAt: r.lastAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }
}

type ComplaintNotice = Extract<NotificationKind, `COMPLAINT_${string}`>;

type Keep = (
  tx: Tx,
  workspaceId: string,
  userId: string,
) => Promise<{ ref: string; bytes: number } | null>;

/** Only the owner holds this permission; it cannot be given to anyone. */
const isOwner = () => actingMember().permissions.includes('ownership.transfer');

const notFound = () => new AppError('COMPLAINT_NOT_FOUND', HttpStatus.NOT_FOUND);
