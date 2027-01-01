import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ASSIGNMENT_LIMITS,
  type FileLink,
  HAND_IN_PAGE_SIZE,
  type HandInFile,
  type HandInItem,
  type HandInPage,
  type handInQuerySchema,
  isLessonReleased,
  type markHandInSchema,
  type StudentAssignment,
  type StudentHandIn,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { HandInStorage } from '../../content/application/hand-in-storage.service.js';
import { orderLocked } from '../../content/application/course-order.service.js';
import { type ExamItem, OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { type HandInCopy, handInFileName, isLate, readHandInFile } from '../domain/hand-in-file.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { AttemptsService } from './attempts.service.js';
import type { AssignmentRow, HandInFileRow, HandInRow } from '../infrastructure/exam.schema.js';

type HandInQuery = z.output<typeof handInQuerySchema>;
type MarkHandIn = z.output<typeof markHandInSchema>;

/** Each send carries up to 5 pictures that are read and made smaller: a modest ceiling. */
const SENDS: RateLimit = { name: 'hand-in-user', limit: 10, windowSeconds: 60 };

interface Scope {
  workspace: { id: string; name: string; slug: string };
  userId: string;
  staff: boolean;
}

interface Loaded {
  found: ExamItem;
  assignment: AssignmentRow;
  locked: boolean;
  waitsFor: StudentAssignment['waitsFor'];
}

/**
 * Hand-ins of answer-sheet assignments (M3.5a, D87 decisions 7 and 8, D89). A student sends up
 * to 5 pictures or PDFs and may send again, replacing them, until the teacher marks the hand-in.
 * After the due time a hand-in is taken and marked late, unless the teacher closed late ones.
 * The files are files of the teacher's workspace and count in its storage; a hand-in is never
 * refused because that storage is full, so a student is not held back by the teacher's plan.
 */
@Injectable()
export class HandInsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AssignmentRepository,
    private readonly items: OutlineItems,
    private readonly storage: HandInStorage,
    private readonly holdings: AccessLookup,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly limiter: RateLimiter,
    private readonly attempts: AttemptsService,
    private readonly notifier: Notifier,
  ) {}

  // ---- The student ----

  async page(slug: string, id: string): Promise<StudentAssignment> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const loaded = await this.load(tx, scope, id);
      const handIn = scope.staff ? undefined : await this.repo.handInOf(tx, id, scope.userId);
      return this.studentView(tx, scope, loaded, handIn);
    });
  }

  /** Sends the hand-in, or sends it again with new files in place of the old ones. */
  async handIn(slug: string, id: string, uploads: Uint8Array[]): Promise<StudentAssignment> {
    const scope = await this.scope(slug);
    if (scope.staff) throw new AppError('ASSIGNMENT_STAFF_PREVIEW', HttpStatus.FORBIDDEN);
    if (!uploads.length || uploads.length > ASSIGNMENT_LIMITS.files) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'files', code: 'INVALID' }],
      });
    }
    await this.limiter.hit(SENDS, scope.userId);
    // Pictures are read before the transaction: it should not wait on them.
    const copies: HandInCopy[] = [];
    for (const upload of uploads) {
      const copy = await readHandInFile(upload);
      if (!copy) throw new AppError('HAND_IN_FILE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
      copies.push(copy);
    }
    const written: string[] = [];
    let outcome: { view: StudentAssignment; released: string[] };
    try {
      outcome = await this.inScope(scope, async (tx) => {
        const loaded = await this.load(tx, scope, id);
        // Answers to questions are sent as an attempt (M3.5b).
        if (loaded.assignment.type !== 'UPLOAD') {
          throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST);
        }
        if (loaded.locked) throw new AppError('ASSIGNMENT_LOCKED', HttpStatus.FORBIDDEN);
        if (loaded.waitsFor) throw orderLocked(loaded.found.course.id, loaded.waitsFor);
        await this.repo.lockStudent(tx, id, scope.userId);
        const existing = await this.repo.handInOf(tx, id, scope.userId);
        if (existing?.markedAt) throw new AppError('HAND_IN_MARKED', HttpStatus.CONFLICT);
        const now = new Date();
        const late = isLate(loaded.assignment.dueAt, now);
        if (late && !loaded.assignment.acceptLate) {
          throw new AppError('ASSIGNMENT_CLOSED', HttpStatus.CONFLICT);
        }
        const released = existing
          ? await this.storage.release(tx, await this.repo.removeFiles(tx, existing.id))
          : [];
        const row = existing
          ? await this.repo.updateHandIn(tx, existing.id, {
              submittedAt: now,
              late,
              sends: existing.sends + 1,
              version: existing.version + 1,
            })
          : await this.repo.insertHandIn(tx, {
              workspaceId: scope.workspace.id,
              assignmentId: id,
              studentUserId: scope.userId,
              submittedAt: now,
              late,
            });
        const files = [];
        for (const [position, copy] of copies.entries()) {
          const file = await this.storage.store(tx, {
            workspaceId: scope.workspace.id,
            userId: scope.userId,
            fileName: handInFileName(position, copy.contentType),
            contentType: copy.contentType,
            bytes: copy.bytes,
          });
          written.push(file.ref);
          files.push({
            workspaceId: scope.workspace.id,
            handInId: row.id,
            mediaAssetId: file.id,
            position,
          });
        }
        await this.repo.addFiles(tx, files);
        await this.notifier.notifyTeam(tx, scope.workspace.id, 'assessment.grade', {
          kind: 'GRADING_WAITING',
          link: '/w/{slug}/grading',
          groupKey: 'grading',
        });
        return { view: await this.studentView(tx, scope, loaded, row), released };
      });
    } catch (error) {
      await this.storage.removeBytes(written);
      throw error;
    }
    await this.storage.removeBytes(outcome.released);
    return outcome.view;
  }

  /** A short-lived address to one of the student's own files. */
  async ownFile(slug: string, id: string, fileId: string): Promise<FileLink> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const file = await this.repo.fileById(tx, fileId);
      const handIn = file && (await this.repo.findHandIn(tx, file.handInId));
      if (!file || !handIn || handIn.assignmentId !== id || handIn.studentUserId !== scope.userId) {
        throw new AppError('HAND_IN_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      return this.link(tx, file);
    });
  }

  // ---- The teacher ----

  async queue(query: HandInQuery): Promise<HandInPage> {
    return this.database.transaction(async (tx) => {
      const filter = { assignmentId: query.assignmentId, state: query.state };
      const rows = await this.repo.queue(tx, {
        ...filter,
        limit: HAND_IN_PAGE_SIZE,
        offset: (query.page - 1) * HAND_IN_PAGE_SIZE,
      });
      const total = await this.repo.total(tx, filter);
      const waiting = await this.repo.waitingByAssignment(tx);
      const titles = await this.items.examTitles(tx, [
        ...waiting.map((w) => w.assignmentId),
        ...rows.map((r) => r.assignmentId),
      ]);
      return {
        assignments: waiting
          .flatMap((w) => {
            const t = titles.get(w.assignmentId);
            return t
              ? [
                  {
                    id: w.assignmentId,
                    title: t.title,
                    courseTitle: t.courseTitle,
                    pending: w.pending,
                  },
                ]
              : [];
          })
          .sort((a, b) => b.pending - a.pending),
        items: await this.toItems(tx, rows, titles),
        total,
        page: query.page,
        pageSize: HAND_IN_PAGE_SIZE,
      };
    });
  }

  async mark(id: string, input: MarkHandIn): Promise<HandInItem> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const handIn = await this.repo.findHandIn(tx, id, true);
      const assignment = handIn && (await this.repo.findAssignment(tx, handIn.assignmentId));
      if (!handIn || !assignment) throw new AppError('HAND_IN_NOT_FOUND', HttpStatus.NOT_FOUND);
      // The student sent it again meanwhile: the teacher marks what they have seen.
      if (handIn.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: handIn.version },
        });
      }
      if (input.score > assignment.maxScore) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'score', code: 'TOO_HIGH' }],
        });
      }
      const marked = await this.repo.updateHandIn(tx, id, {
        score: input.score,
        note: input.note || null,
        markedByUserId: actor.userId,
        markedAt: new Date(),
        version: handIn.version + 1,
      });
      await this.audit.record(tx, {
        action: 'assessment.hand_in.mark',
        entityType: 'hand_in',
        entityId: id,
        before: { score: handIn.score },
        after: { score: input.score },
      });
      const titles = await this.items.examTitles(tx, [handIn.assignmentId]);
      // Marked again: the student's unread one takes the new mark.
      await this.notifier.notify(tx, [handIn.studentUserId], actor.workspaceId, {
        kind: 'HAND_IN_MARKED',
        params: { title: titles.get(handIn.assignmentId)?.title ?? '' },
        link: '/learn/results',
        groupKey: `hand-in:${handIn.id}`,
      });
      const [item] = await this.toItems(tx, [marked], titles);
      return item;
    });
  }

  /** A short-lived address to a hand-in's file, for the teacher's team. */
  async teamFile(fileId: string): Promise<FileLink> {
    return this.database.transaction(async (tx) => {
      const file = await this.repo.fileById(tx, fileId);
      if (!file) throw new AppError('HAND_IN_NOT_FOUND', HttpStatus.NOT_FOUND);
      return this.link(tx, file);
    });
  }

  // ---- Helpers ----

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

  /** The assignment as students may see it: released. Otherwise it does not exist for them. */
  private async load(tx: Tx, scope: Scope, id: string): Promise<Loaded> {
    const found = await this.items.assignment(tx, id);
    const assignment = found && (await this.repo.findAssignment(tx, id));
    if (!found || !assignment) throw new AppError('ASSIGNMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (scope.staff) return { found, assignment, locked: false, waitsFor: null };
    if (!isLessonReleased(found.course, found.item)) {
      throw new AppError('ASSIGNMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    const holds = !!(await this.holdings.holding(tx, scope.userId, {
      kind: 'COURSE',
      id: found.course.id,
    }));
    const locked = !holds && !found.item.isFreePreview;
    const waitsFor = locked
      ? null
      : await this.items.waitsFor(tx, found.course, id, {
          userId: scope.userId,
          staff: false,
          holds,
        });
    return { found, assignment, locked, waitsFor };
  }

  private async studentView(
    tx: Tx,
    scope: Scope,
    { found, assignment, locked, waitsFor }: Loaded,
    handIn: HandInRow | undefined,
  ): Promise<StudentAssignment> {
    const lateNow = isLate(assignment.dueAt, new Date());
    const open = !scope.staff && !locked && !waitsFor;
    const questions =
      assignment.type === 'QUESTIONS'
        ? await this.attempts.assignmentWork(tx, found, assignment, {
            userId: scope.userId,
            staff: scope.staff,
            open,
          })
        : null;
    // Without questions yet, students do not see it (like an exam).
    if (questions && !questions.questionCount && !scope.staff) {
      throw new AppError('ASSIGNMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    const files = handIn ? await this.files(tx, [handIn.id]) : new Map<string, HandInFile[]>();
    const own: StudentHandIn | null = handIn
      ? {
          submittedAt: handIn.submittedAt.toISOString(),
          late: handIn.late,
          sends: handIn.sends,
          files: files.get(handIn.id) ?? [],
          score: handIn.score,
          note: handIn.note,
          markedAt: handIn.markedAt?.toISOString() ?? null,
        }
      : null;
    return {
      id: assignment.lessonId,
      title: found.item.title,
      instructions: found.item.description ?? '',
      unitTitle: found.unitTitle,
      course: { id: found.course.id, title: found.course.title },
      teacher: { slug: scope.workspace.slug, name: scope.workspace.name },
      type: assignment.type,
      maxScore: questions ? questions.totalPoints : assignment.maxScore,
      dueAt: assignment.dueAt?.toISOString() ?? null,
      acceptLate: assignment.acceptLate,
      locked,
      waitsFor,
      preview: scope.staff,
      canHandIn: !questions && open && !handIn?.markedAt && (!lateNow || assignment.acceptLate),
      lateNow,
      handIn: own,
      questions,
    };
  }

  /** The files of these hand-ins, in order; removed ones are left out. */
  private async files(tx: Tx, handInIds: string[]): Promise<Map<string, HandInFile[]>> {
    const rows = await this.repo.filesOf(tx, handInIds);
    const described = await this.storage.describe(
      tx,
      rows.map((r) => r.mediaAssetId),
    );
    const result = new Map<string, HandInFile[]>();
    for (const row of rows) {
      const file = described.get(row.mediaAssetId);
      if (!file) continue;
      result.set(row.handInId, [
        ...(result.get(row.handInId) ?? []),
        {
          id: row.id,
          fileName: file.fileName,
          contentType: file.contentType,
          sizeBytes: file.sizeBytes,
        },
      ]);
    }
    return result;
  }

  private async link(tx: Tx, file: HandInFileRow): Promise<FileLink> {
    const url = await this.storage.url(tx, file.mediaAssetId);
    if (!url) throw new AppError('HAND_IN_NOT_FOUND', HttpStatus.NOT_FOUND);
    return { url };
  }

  private async toItems(
    tx: Tx,
    rows: HandInRow[],
    titles: Map<string, { title: string; courseTitle: string }>,
  ): Promise<HandInItem[]> {
    const assignments = new Map(
      (
        await this.repo.findAssignments(
          tx,
          rows.map((r) => r.assignmentId),
        )
      ).map((a) => [a.lessonId, a]),
    );
    const files = await this.files(
      tx,
      rows.map((r) => r.id),
    );
    const people = await this.accounts.findMany(tx, [
      ...rows.map((r) => r.studentUserId),
      ...rows.flatMap((r) => (r.markedByUserId ? [r.markedByUserId] : [])),
    ]);
    return rows.map((r) => ({
      id: r.id,
      assignmentId: r.assignmentId,
      assignmentTitle: titles.get(r.assignmentId)?.title ?? '',
      courseTitle: titles.get(r.assignmentId)?.courseTitle ?? '',
      maxScore: assignments.get(r.assignmentId)?.maxScore ?? 0,
      dueAt: assignments.get(r.assignmentId)?.dueAt?.toISOString() ?? null,
      student: { id: r.studentUserId, name: people.get(r.studentUserId)?.fullName ?? '' },
      submittedAt: r.submittedAt.toISOString(),
      late: r.late,
      sends: r.sends,
      files: files.get(r.id) ?? [],
      score: r.score,
      note: r.note,
      markedAt: r.markedAt?.toISOString() ?? null,
      markedBy: r.markedByUserId ? (people.get(r.markedByUserId)?.fullName ?? null) : null,
      version: r.version,
    }));
  }
}
