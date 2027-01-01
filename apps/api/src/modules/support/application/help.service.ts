import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AskHelp,
  type FileLink,
  HELP_LIMITS,
  type HelpAbout,
  type HelpRequestDetail,
  type HelpRequestSummary,
  type HelpUpdates,
  isLessonReleased,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AttemptsService } from '../../assessment/application/attempts.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { helpQuestion, readHelpPicture, statusAfter } from '../domain/help.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';
import { HelpView } from './help-view.js';

/** New requests: a handful an hour is plenty for real questions. */
const ASKS: RateLimit = { name: 'help-ask', limit: 10, windowSeconds: 3600 };
/** Messages, each may carry a picture that is read and made smaller. */
const MESSAGES: RateLimit = { name: 'help-message', limit: 30, windowSeconds: 600 };

/** How many requests the student's list shows. */
const MINE_LIMIT = 100;

interface Workspace {
  id: string;
  name: string;
  slug: string;
}

/**
 * A student's help requests (M4.3, D91, D92). A request is asked about a lesson the student may
 * watch, or about an exam they finished (one question of it once its review shows), with words
 * and one picture. The student follows it from their own list across teachers.
 */
@Injectable()
export class HelpService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TicketRepository,
    private readonly pictures: HelpPictureStore,
    private readonly view: HelpView,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly attempts: AttemptsService,
    private readonly access: WorkspaceAccessService,
    private readonly limiter: RateLimiter,
    private readonly notifier: Notifier,
  ) {}

  async ask(slug: string, input: AskHelp, upload?: Uint8Array): Promise<HelpRequestDetail> {
    const userId = currentUserId();
    const workspace = await this.database.transaction((tx) => this.items.workspace(tx, slug), {});
    if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    // The team answers requests; it does not send them to its own teacher.
    if (await this.access.resolve(workspace.id, userId)) {
      throw new AppError('HELP_STAFF', HttpStatus.FORBIDDEN);
    }
    await this.limiter.hit(ASKS, userId);
    const picture = upload ? await this.readPicture(upload) : undefined;
    // An exam's result is read as the student sees it, with its own checks (ownership, review).
    const result =
      input.kind === 'LESSON' ? null : await this.attempts.result(slug, input.attemptId);
    let written: string | undefined;
    try {
      return await this.inScope(workspace, userId, async (tx) => {
        const about =
          input.kind === 'LESSON'
            ? await this.lessonAbout(tx, workspace, userId, input.lessonId)
            : await this.examAbout(tx, result!, input);
        await this.repo.lockStudent(tx, workspace.id, userId);
        if ((await this.repo.openOf(tx, workspace.id, userId)) >= HELP_LIMITS.openPerStudent) {
          throw new AppError('HELP_OPEN_LIMIT', HttpStatus.CONFLICT, {
            extensions: { limit: HELP_LIMITS.openPerStudent },
          });
        }
        if (picture) written = await this.pictures.write(tx, workspace.id, userId, picture);
        const row = await this.repo.insert(tx, {
          workspaceId: workspace.id,
          studentUserId: userId,
          courseId: about.courseId,
          about,
        });
        await this.repo.addMessage(tx, {
          workspaceId: workspace.id,
          ticketId: row.id,
          studentUserId: userId,
          authorUserId: userId,
          fromTeam: false,
          body: input.body,
          pictureRef: written ?? null,
          pictureBytes: picture?.length ?? null,
        });
        await this.tellTeam(tx, workspace.id);
        return this.view.detail(tx, row, false);
      });
    } catch (error) {
      if (written) await this.pictures.remove([written]);
      throw error;
    }
  }

  /** The student's requests to every teacher, newest activity first. */
  async mine(): Promise<HelpRequestSummary[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) =>
        this.view.summaries(tx, await this.repo.ofStudent(tx, userId, MINE_LIMIT), false),
      { userId },
    );
  }

  async detail(id: string): Promise<HelpRequestDetail> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => this.view.detail(tx, await this.own(tx, id, userId), false),
      { userId },
    );
  }

  /** What changed since the student's copy, asked every few seconds while it is open. */
  async updates(id: string, after: { messages: number; events: number }): Promise<HelpUpdates> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => this.view.updates(tx, await this.own(tx, id, userId), after, false),
      { userId },
    );
  }

  async reply(id: string, body: string, upload?: Uint8Array): Promise<HelpRequestDetail> {
    const userId = currentUserId();
    const found = await this.database.transaction((tx) => this.own(tx, id, userId), { userId });
    await this.limiter.hit(MESSAGES, userId);
    const picture = upload ? await this.readPicture(upload) : undefined;
    const workspace = { id: found.workspaceId, name: '', slug: '' };
    let written: string | undefined;
    try {
      return await this.inScope(workspace, userId, async (tx) => {
        const row = await this.repo.lock(tx, id);
        if (row?.type !== 'HELP' || row.studentUserId !== userId) {
          throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
        }
        const status = statusAfter(row.status, false);
        if (!status) throw new AppError('HELP_CLOSED', HttpStatus.CONFLICT);
        if (picture) written = await this.pictures.write(tx, row.workspaceId, userId, picture);
        await this.repo.addMessage(tx, {
          workspaceId: row.workspaceId,
          ticketId: row.id,
          studentUserId: userId,
          authorUserId: userId,
          fromTeam: false,
          body,
          pictureRef: written ?? null,
          pictureBytes: picture?.length ?? null,
        });
        const updated = await this.repo.update(tx, row.id, {
          status,
          messageCount: row.messageCount + 1,
          lastAt: new Date(),
          version: row.version + 1,
        });
        await this.tellTeam(tx, row.workspaceId, row.assigneeUserId);
        return this.view.detail(tx, updated, false);
      });
    } catch (error) {
      if (written) await this.pictures.remove([written]);
      throw error;
    }
  }

  /** The student closes their own request: it was answered, or no longer needed. */
  async close(id: string): Promise<HelpRequestDetail> {
    const userId = currentUserId();
    const found = await this.database.transaction((tx) => this.own(tx, id, userId), { userId });
    return this.inScope({ id: found.workspaceId, name: '', slug: '' }, userId, async (tx) => {
      const row = await this.repo.lock(tx, id);
      if (row?.type !== 'HELP' || row.studentUserId !== userId) {
        throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      if (row.status === 'CLOSED') return this.view.detail(tx, row, false);
      const updated = await this.repo.update(tx, row.id, {
        status: 'CLOSED',
        closedAt: new Date(),
        closedByUserId: userId,
        version: row.version + 1,
      });
      await this.repo.addEvent(tx, {
        workspaceId: row.workspaceId,
        ticketId: row.id,
        studentUserId: userId,
        kind: 'CLOSED',
        actorUserId: userId,
      });
      return this.view.detail(tx, updated, false);
    });
  }

  /** A short-lived address to a picture of the student's own request. */
  async picture(id: string, messageId: string): Promise<FileLink> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        await this.own(tx, id, userId);
        const message = await this.repo.message(tx, messageId);
        if (!message || message.ticketId !== id || !message.pictureRef) {
          throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
        }
        return { url: await this.pictures.url(message.pictureRef, message.pictureBytes ?? 0) };
      },
      { userId },
    );
  }

  // ---- Helpers ----

  private inScope<T>(workspace: Workspace, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, { workspaceId: workspace.id, userId });
  }

  private async own(tx: Tx, id: string, userId: string): Promise<TicketRow> {
    const row = await this.repo.find(tx, id);
    if (row?.type !== 'HELP' || row.studentUserId !== userId) {
      throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return row;
  }

  private async readPicture(upload: Uint8Array): Promise<Uint8Array> {
    const picture = await readHelpPicture(upload);
    if (!picture) throw new AppError('HELP_PICTURE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    return picture;
  }

  /** A lesson the student may watch: released, and held or a free preview. */
  private async lessonAbout(
    tx: Tx,
    workspace: Workspace,
    userId: string,
    lessonId: string,
  ): Promise<HelpAbout> {
    const found = await this.items.lesson(tx, lessonId);
    const missing = () => new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    if (!found || found.course.workspaceId !== workspace.id) throw missing();
    if (!isLessonReleased(found.course, found.item)) throw missing();
    const holds = await this.holdings.holding(tx, userId, { kind: 'COURSE', id: found.course.id });
    if (!holds && !found.item.isFreePreview) throw missing();
    return {
      kind: 'LESSON',
      courseId: found.course.id,
      courseTitle: found.course.title,
      lessonId: found.item.id,
      title: found.item.title,
      attemptId: null,
      question: null,
    };
  }

  private async examAbout(
    tx: Tx,
    result: Awaited<ReturnType<AttemptsService['result']>>,
    input: Exclude<AskHelp, { kind: 'LESSON' }>,
  ): Promise<HelpAbout> {
    const titles = await this.items.examTitles(tx, [result.examId]);
    const item = titles.get(result.examId);
    if (!item) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    let question: HelpAbout['question'] = null;
    if (input.kind === 'QUESTION') {
      // Right answers leave the server only once the review shows (D87, D90).
      const at = result.revealed
        ? result.questions.findIndex((q) => q.id === input.questionId)
        : -1;
      if (at === -1) throw new AppError('HELP_QUESTION_HIDDEN', HttpStatus.CONFLICT);
      question = helpQuestion(result.questions[at], at + 1);
    }
    return {
      kind: input.kind,
      courseId: item.courseId,
      courseTitle: item.courseTitle,
      lessonId: result.examId,
      title: item.title,
      attemptId: result.id,
      question,
    };
  }

  /** A held request tells its holder only; otherwise the whole team hears. */
  private tellTeam(tx: Tx, workspaceId: string, holder: string | null = null): Promise<void> {
    if (holder) {
      return this.notifier.notify(tx, [holder], workspaceId, {
        kind: 'HELP_WAITING',
        link: '/w/{slug}/help',
        groupKey: 'help',
      });
    }
    return this.notifier.notifyTeam(tx, workspaceId, 'support.ticket.view', {
      kind: 'HELP_WAITING',
      link: '/w/{slug}/help',
      groupKey: 'help',
    });
  }
}
