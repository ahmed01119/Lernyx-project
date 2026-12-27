import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ANSWER_GRACE_SECONDS,
  type AttemptAnswer,
  type AttemptResult,
  type AttemptSummary,
  type OrderStep,
  type AttemptView,
  isLessonReleased,
  passState,
  type saveAnswersSchema,
  type StudentExam,
  type StudentQuestionsWork,
} from '@edu/shared';
import type { z } from 'zod';
import { Notifier } from '../../notifications/application/notifier.js';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { type ExamItem, OutlineItems } from '../../content/application/outline-items.service.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import {
  arrange,
  assignmentDeadline,
  assignmentRevealed,
  canChangeAnswers,
  deadlineOf,
  isRevealed,
  mark,
  windowState,
  withExtraAttempts,
} from '../domain/grading.js';
import { isLate } from '../domain/hand-in-file.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { type AnswerInput, AttemptRepository } from '../infrastructure/attempt.repository.js';
import { ExamRepository, type PlacedQuestion } from '../infrastructure/exam.repository.js';
import { ExtraAttemptRepository } from '../infrastructure/extra-attempt.repository.js';
import type {
  AssignmentRow,
  AttemptAnswerRow,
  ExamAttemptRow,
  ExamRow,
} from '../infrastructure/exam.schema.js';

type SaveAnswers = z.output<typeof saveAnswersSchema>;

/** Saving is called on every choice; a generous ceiling against a runaway client. */
const SAVES: RateLimit = { name: 'exam-save-user', limit: 240, windowSeconds: 60 };
const STARTS: RateLimit = { name: 'exam-start-user', limit: 20, windowSeconds: 60 };

interface Scope {
  workspace: { id: string; name: string; slug: string };
  userId: string;
  /** On the teacher's team: sees the exam page, cannot start an attempt. */
  staff: boolean;
}

interface Loaded {
  found: ExamItem;
  exam: ExamRow;
  /** A questions assignment (M3.5b): its due time rules instead of the exam's settings. */
  assignment: AssignmentRow | null;
  placed: PlacedQuestion[];
  locked: boolean;
  /** A fixed order (M3.4): the lesson or exam to finish first. */
  waitsFor: OrderStep | null;
}

/**
 * A student taking an exam (M3.2, D87). The server keeps the time: an attempt left open past its
 * deadline (plus a short grace for answers sent on reconnecting) is closed and marked the next
 * time anyone reads it, with no background job. Right answers leave the server only in a result,
 * and only once the teacher's reveal rule allows.
 */
@Injectable()
export class AttemptsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly exams: ExamRepository,
    private readonly attempts: AttemptRepository,
    private readonly assignments: AssignmentRepository,
    private readonly extras: ExtraAttemptRepository,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly access: WorkspaceAccessService,
    private readonly limiter: RateLimiter,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    private readonly notifier: Notifier,
  ) {}

  /** The exam's page: what it is, whether the student may start, and past attempts. */
  async exam(slug: string, examId: string): Promise<StudentExam> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const loaded = await this.load(tx, scope, examId, false);
      const now = new Date();
      const rows = await this.closeExpired(tx, loaded, scope, now);
      return this.page(scope, loaded, rows, now);
    });
  }

  /** Starts an attempt, or returns the one already going on (one at a time). */
  async start(slug: string, examId: string): Promise<AttemptView> {
    const scope = await this.scope(slug);
    if (scope.staff) throw new AppError('EXAM_STAFF_PREVIEW', HttpStatus.FORBIDDEN);
    await this.limiter.hit(STARTS, scope.userId);
    return this.inScope(scope, async (tx) => {
      const loaded = await this.load(tx, scope, examId, true);
      if (loaded.locked) {
        throw new AppError(
          loaded.assignment ? 'ASSIGNMENT_LOCKED' : 'EXAM_LOCKED',
          HttpStatus.FORBIDDEN,
          { extensions: { courseId: loaded.found.course.id } },
        );
      }
      await this.attempts.lockStudent(tx, examId, scope.userId);
      const now = new Date();
      const rows = await this.closeExpired(tx, loaded, scope, now);
      const open = rows.find((r) => !r.submittedAt);
      if (open) return this.view(open, loaded, await this.attempts.answersOf(tx, open.id), now);
      if (loaded.waitsFor) {
        throw new AppError('ORDER_LOCKED', HttpStatus.FORBIDDEN, {
          extensions: { courseId: loaded.found.course.id, before: loaded.waitsFor },
        });
      }
      if (loaded.assignment) return this.startAssignment(tx, scope, loaded, rows, now);
      // Asked for the right answers (D90): no more attempts.
      if (rows.some((r) => r.answersSeenAt)) {
        throw new AppError('EXAM_ANSWERS_SEEN', HttpStatus.CONFLICT);
      }
      const state = windowState(loaded.exam, now);
      if (state === 'NOT_OPEN') {
        throw new AppError('EXAM_NOT_OPEN', HttpStatus.CONFLICT, {
          extensions: { opensAt: loaded.exam.opensAt?.toISOString() },
        });
      }
      if (state === 'CLOSED') throw new AppError('EXAM_CLOSED', HttpStatus.CONFLICT);
      if (rows.length >= loaded.exam.maxAttempts) {
        throw new AppError('EXAM_ATTEMPTS_USED', HttpStatus.CONFLICT);
      }
      const attempt = await this.insert(tx, scope, loaded, {
        number: (rows.at(-1)?.number ?? 0) + 1,
        now,
        deadlineAt: deadlineOf(now, loaded.exam.durationMinutes, loaded.exam.closesAt),
      });
      return this.view(attempt, loaded, [], now);
    });
  }

  /**
   * Asks to see the right answers of an exam whose teacher shows them on request (D90). From then
   * on the student starts it no more. Refused while an attempt is going on.
   */
  async requestAnswers(slug: string, attemptId: string): Promise<AttemptResult> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { attempt, loaded } = await this.own(tx, scope, attemptId, false);
      if (loaded.assignment || loaded.exam.reveal !== 'ON_REQUEST') {
        throw new AppError('ATTEMPT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.attempts.lockStudent(tx, attempt.examId, scope.userId);
      const now = new Date();
      const rows = await this.closeExpired(tx, loaded, scope, now);
      if (rows.some((r) => !r.submittedAt)) {
        throw new AppError('ATTEMPT_IN_PROGRESS', HttpStatus.CONFLICT);
      }
      const current = rows.find((r) => r.id === attempt.id)!;
      if (!rows.some((r) => r.answersSeenAt)) await this.attempts.markSeen(tx, attempt.id, now);
      return this.build(tx, current, loaded, now);
    });
  }

  /**
   * The student's work on a questions assignment (M3.5b), for its page, in the caller's
   * transaction and scope. Answers left open past their time are sent first.
   */
  async assignmentWork(
    tx: Tx,
    found: ExamItem,
    assignment: AssignmentRow,
    student: { userId: string; staff: boolean; open: boolean },
  ): Promise<StudentQuestionsWork> {
    const exam = await this.exams.findExam(tx, assignment.lessonId);
    const placed = exam ? await this.exams.placed(tx, assignment.lessonId) : [];
    const totalPoints = placed.reduce((sum, p) => sum + p.placement.points, 0);
    const work: StudentQuestionsWork = {
      questionCount: placed.length,
      totalPoints,
      openAttemptId: null,
      canAnswer: false,
      sent: null,
    };
    if (!exam || student.staff) return work;
    const loaded = { found, exam, assignment, placed, locked: false, waitsFor: null };
    const now = new Date();
    const rows: ExamAttemptRow[] = [];
    for (const row of await this.attempts.attemptsOf(tx, exam.lessonId, student.userId)) {
      rows.push(await this.closeIfExpired(tx, row, loaded, now));
    }
    const open = rows.find((r) => !r.submittedAt);
    const sent = rows.find((r) => r.submittedAt);
    const late = isLate(assignment.dueAt, now);
    if (open) return { ...work, openAttemptId: open.id, canAnswer: student.open };
    if (!sent) {
      return { ...work, canAnswer: student.open && (!late || assignment.acceptLate) };
    }
    const canChange =
      student.open &&
      canChangeAnswers(assignment.dueAt, now, await this.attempts.teacherMarked(tx, sent.id));
    const revealed = assignmentRevealed(assignment.dueAt, now);
    return {
      ...work,
      canAnswer: canChange,
      sent: {
        attemptId: sent.id,
        submittedAt: sent.submittedAt!.toISOString(),
        late: isLate(assignment.dueAt, sent.submittedAt!),
        canChange,
        revealed,
        score: revealed ? sent.score : null,
        maxScore: sent.maxScore,
        pendingEssays: revealed ? sent.pendingEssays : 0,
      },
    };
  }

  /** An attempt going on, to resume it (after a reload or on another device). */
  async attempt(slug: string, attemptId: string): Promise<AttemptView> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { attempt, loaded } = await this.own(tx, scope, attemptId, false);
      const now = new Date();
      const current = await this.closeIfExpired(tx, attempt, loaded, now);
      const answers = current.submittedAt ? [] : await this.attempts.answersOf(tx, attempt.id);
      return this.view(current, loaded, answers, now);
    });
  }

  /** Saves answers as they are chosen; ones sent after the time and its grace are refused. */
  async save(slug: string, attemptId: string, input: SaveAnswers): Promise<{ savedAt: string }> {
    const scope = await this.scope(slug);
    await this.limiter.hit(SAVES, scope.userId);
    const result = await this.inScope(scope, async (tx) => {
      const { attempt, loaded } = await this.own(tx, scope, attemptId, true);
      const now = new Date();
      if (attempt.submittedAt) return 'finished' as const;
      if (expired(attempt, now)) {
        await this.finish(tx, attempt, loaded, attempt.deadlineAt!, true);
        return 'finished' as const;
      }
      await this.attempts.saveAnswers(tx, attempt, checked(input.answers, attempt, loaded));
      return now;
    });
    // Thrown after the transaction so closing the attempt is kept.
    if (result === 'finished') throw new AppError('ATTEMPT_FINISHED', HttpStatus.CONFLICT);
    return { savedAt: result.toISOString() };
  }

  /** Records that the student left the exam's tab, for the teacher; no penalty. */
  async away(slug: string, attemptId: string): Promise<void> {
    const scope = await this.scope(slug);
    await this.limiter.hit(SAVES, scope.userId);
    await this.inScope(scope, async (tx) => {
      const { attempt } = await this.own(tx, scope, attemptId, false);
      if (!attempt.submittedAt) await this.attempts.addAway(tx, attempt.id);
    });
  }

  /** Submits and marks the attempt; submitting again returns the same result. */
  async submit(slug: string, attemptId: string): Promise<AttemptResult> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { attempt, loaded } = await this.own(tx, scope, attemptId, true);
      const now = new Date();
      let done = attempt;
      if (!attempt.submittedAt) {
        const late = !!attempt.deadlineAt && now > attempt.deadlineAt;
        done = await this.finish(tx, attempt, loaded, late ? attempt.deadlineAt! : now, late);
      }
      return this.build(tx, done, loaded, now);
    });
  }

  /** A finished attempt's mark, and its review once the teacher's reveal rule allows. */
  async result(slug: string, attemptId: string): Promise<AttemptResult> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { attempt, loaded } = await this.own(tx, scope, attemptId, false);
      const now = new Date();
      const current = await this.closeIfExpired(tx, attempt, loaded, now);
      if (!current.submittedAt) throw new AppError('ATTEMPT_NOT_FOUND', HttpStatus.NOT_FOUND);
      return this.build(tx, current, loaded, now);
    });
  }

  /**
   * Closes and marks the given attempts of one exam whose time ran out, in the caller's transaction
   * and scope, so results count them (M3.3b). Others are left as they are.
   */
  async closeExpiredOf(tx: Tx, examId: string, rows: ExamAttemptRow[]): Promise<void> {
    if (!rows.length) return;
    const found = await this.items.questioned(tx, examId);
    const exam = found && (await this.exams.findExam(tx, examId));
    if (!found || !exam) return;
    const placed = await this.exams.placed(tx, examId);
    const assignment = await this.assignmentOf(tx, found);
    const loaded = { found, exam, assignment, placed, locked: false, waitsFor: null };
    const now = new Date();
    for (const row of rows) await this.closeIfExpired(tx, row, loaded, now);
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

  /**
   * The exam as students may see it: released, with questions. Otherwise it does not exist for
   * them. The team sees it always.
   */
  private async load(tx: Tx, scope: Scope, examId: string, assignments: boolean): Promise<Loaded> {
    const found = assignments
      ? await this.items.questioned(tx, examId)
      : await this.items.exam(tx, examId);
    const settings = found && (await this.exams.findExam(tx, examId));
    const assignment = found ? await this.assignmentOf(tx, found) : null;
    const missing = assignment ? 'ASSIGNMENT_NOT_FOUND' : 'EXAM_NOT_FOUND';
    // An assignment's questions count only while it is a questions assignment.
    if (
      !found ||
      !settings ||
      (found.item.kind === 'ASSIGNMENT' && assignment?.type !== 'QUESTIONS')
    ) {
      throw new AppError(missing, HttpStatus.NOT_FOUND);
    }
    // Extra attempts given to this student (M4.4b): more tries and maybe a later closing time.
    const exam =
      scope.staff || assignment
        ? settings
        : withExtraAttempts(settings, await this.extras.of(tx, examId, scope.userId));
    const placed = await this.exams.placed(tx, examId);
    if (scope.staff) return { found, exam, assignment, placed, locked: false, waitsFor: null };
    if (!placed.length || !isLessonReleased(found.course, found.item)) {
      throw new AppError(missing, HttpStatus.NOT_FOUND);
    }
    const holds = !!(await this.holdings.holding(tx, scope.userId, {
      kind: 'COURSE',
      id: found.course.id,
    }));
    const locked = !holds && !found.item.isFreePreview;
    const waitsFor = locked
      ? null
      : await this.items.waitsFor(tx, found.course, examId, {
          userId: scope.userId,
          staff: false,
          holds,
        });
    return { found, exam, assignment, placed, locked, waitsFor };
  }

  private async assignmentOf(tx: Tx, found: ExamItem): Promise<AssignmentRow | null> {
    if (found.item.kind !== 'ASSIGNMENT') return null;
    return (await this.assignments.findAssignment(tx, found.item.id)) ?? null;
  }

  /**
   * Starts a questions assignment (M3.5b), or opens sent answers again to change them before the
   * due time (D89 decision 3), with what was saved.
   */
  private async startAssignment(
    tx: Tx,
    scope: Scope,
    loaded: Loaded,
    rows: ExamAttemptRow[],
    now: Date,
  ): Promise<AttemptView> {
    const assignment = loaded.assignment!;
    const sent = rows.find((r) => r.submittedAt);
    if (sent) {
      if (await this.attempts.teacherMarked(tx, sent.id)) {
        throw new AppError('HAND_IN_MARKED', HttpStatus.CONFLICT);
      }
      if (!canChangeAnswers(assignment.dueAt, now, false)) {
        throw new AppError('ASSIGNMENT_CLOSED', HttpStatus.CONFLICT);
      }
      const reopened = await this.attempts.reopen(
        tx,
        sent.id,
        assignmentDeadline(assignment, now, true),
      );
      return this.view(reopened, loaded, await this.attempts.answersOf(tx, sent.id), now);
    }
    if (isLate(assignment.dueAt, now) && !assignment.acceptLate) {
      throw new AppError('ASSIGNMENT_CLOSED', HttpStatus.CONFLICT);
    }
    const attempt = await this.insert(tx, scope, loaded, {
      number: 1,
      now,
      deadlineAt: assignmentDeadline(assignment, now, false),
    });
    return this.view(attempt, loaded, [], now);
  }

  private insert(
    tx: Tx,
    scope: Scope,
    loaded: Loaded,
    at: { number: number; now: Date; deadlineAt: Date | null },
  ): Promise<ExamAttemptRow> {
    const { exam } = loaded;
    // A questions assignment keeps the teacher's order.
    const shuffle = !loaded.assignment;
    const questions = arrange(loaded.placed, shuffle && exam.shuffleQuestions);
    return this.attempts.insertAttempt(tx, {
      workspaceId: scope.workspace.id,
      examId: exam.lessonId,
      studentUserId: scope.userId,
      number: at.number,
      questionOrder: questions.map((p) => p.question.id),
      optionOrder: Object.fromEntries(
        questions
          .filter((p) => p.options.length)
          .map((p) => [
            p.question.id,
            arrange(p.options, shuffle && exam.shuffleOptions).map((o) => o.id),
          ]),
      ),
      startedAt: at.now,
      deadlineAt: at.deadlineAt,
    });
  }

  /** The student's own attempt and its exam. Others' attempts do not exist for them. */
  private async own(tx: Tx, scope: Scope, attemptId: string, lock: boolean) {
    const attempt = await this.attempts.findAttempt(tx, attemptId, lock);
    if (!attempt || attempt.studentUserId !== scope.userId) {
      throw new AppError('ATTEMPT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    const found = await this.items.questioned(tx, attempt.examId);
    const settings = found && (await this.exams.findExam(tx, attempt.examId));
    if (!found || !settings) throw new AppError('ATTEMPT_NOT_FOUND', HttpStatus.NOT_FOUND);
    const placed = await this.exams.placed(tx, attempt.examId);
    const assignment = await this.assignmentOf(tx, found);
    // The exam as this student sees it (M4.4b): right answers after closing wait for their own
    // closing time.
    const exam = assignment
      ? settings
      : withExtraAttempts(settings, await this.extras.of(tx, attempt.examId, scope.userId));
    return {
      attempt,
      loaded: { found, exam, assignment, placed, locked: false, waitsFor: null },
    };
  }

  /** The student's attempts of this exam, with any left open past its time closed and marked. */
  private async closeExpired(
    tx: Tx,
    loaded: Loaded,
    scope: Scope,
    now: Date,
  ): Promise<ExamAttemptRow[]> {
    const rows = await this.attempts.attemptsOf(tx, loaded.exam.lessonId, scope.userId);
    const current: ExamAttemptRow[] = [];
    for (const row of rows) current.push(await this.closeIfExpired(tx, row, loaded, now));
    return current;
  }

  private async closeIfExpired(
    tx: Tx,
    attempt: ExamAttemptRow,
    loaded: Loaded,
    now: Date,
  ): Promise<ExamAttemptRow> {
    if (attempt.submittedAt || !expired(attempt, now)) return attempt;
    const locked = await this.attempts.findAttempt(tx, attempt.id, true);
    if (!locked || locked.submittedAt) return locked ?? attempt;
    return this.finish(tx, locked, loaded, locked.deadlineAt!, true);
  }

  /** Marks every answer and closes the attempt. Written answers wait for the teacher. */
  private async finish(
    tx: Tx,
    attempt: ExamAttemptRow,
    loaded: Loaded,
    submittedAt: Date,
    byTimer: boolean,
  ): Promise<ExamAttemptRow> {
    const answers = new Map(
      (await this.attempts.answersOf(tx, attempt.id)).map((a) => [a.questionId, a]),
    );
    let score = 0;
    let maxScore = 0;
    let pendingEssays = 0;
    for (const p of inOrder(attempt, loaded.placed)) {
      const given = answers.get(p.question.id);
      const earned = mark(
        {
          kind: p.question.kind,
          points: p.placement.points,
          rightOptionIds: p.options.filter((o) => o.isCorrect).map((o) => o.id),
          answer: p.question.answer,
        },
        given && { optionIds: given.optionIds, answer: given.answer, text: given.text ?? '' },
      );
      maxScore += p.placement.points;
      if (earned === null) pendingEssays++;
      else score += earned;
      if (given && earned !== null) await this.attempts.setEarned(tx, given.id, earned);
    }
    const done = await this.attempts.finish(tx, attempt.id, {
      submittedAt,
      byTimer,
      score,
      maxScore,
      pendingEssays,
    });
    if (pendingEssays > 0) {
      await this.notifier.notifyTeam(tx, attempt.workspaceId, 'assessment.grade', {
        kind: 'GRADING_WAITING',
        link: '/w/{slug}/grading',
        groupKey: 'grading',
      });
    }
    return done;
  }

  private page(scope: Scope, loaded: Loaded, rows: ExamAttemptRow[], now: Date): StudentExam {
    const { found, exam, placed } = loaded;
    const state = windowState(exam, now);
    const open = rows.find((r) => !r.submittedAt);
    const finished = rows.filter((r) => r.submittedAt);
    return {
      id: exam.lessonId,
      title: found.item.title,
      instructions: found.item.description ?? '',
      unitTitle: found.unitTitle,
      course: { id: found.course.id, title: found.course.title },
      teacher: { slug: scope.workspace.slug, name: scope.workspace.name },
      questionCount: placed.length,
      totalPoints: placed.reduce((sum, p) => sum + p.placement.points, 0),
      durationMinutes: exam.durationMinutes,
      opensAt: exam.opensAt?.toISOString() ?? null,
      closesAt: exam.closesAt?.toISOString() ?? null,
      maxAttempts: exam.maxAttempts,
      reveal: exam.reveal,
      passPercent: exam.passPercent,
      state,
      locked: loaded.locked,
      waitsFor: loaded.waitsFor,
      preview: scope.staff,
      // An attempt already going on may always be resumed.
      canStart:
        !scope.staff &&
        !loaded.locked &&
        (!!open ||
          (!loaded.waitsFor &&
            state === 'OPEN' &&
            rows.length < exam.maxAttempts &&
            !rows.some((r) => r.answersSeenAt))),
      openAttemptId: open?.id ?? null,
      answersSeen: rows.some((r) => r.answersSeenAt),
      attempts: rows.map((r) => summary(r, exam.passPercent)),
      bestScore: finished.length ? Math.max(...finished.map((r) => r.score ?? 0)) : null,
    };
  }

  private view(
    attempt: ExamAttemptRow,
    loaded: Loaded,
    answers: AttemptAnswerRow[],
    now: Date,
  ): AttemptView {
    return {
      id: attempt.id,
      examId: attempt.examId,
      number: attempt.number,
      title: loaded.found.item.title,
      deadlineAt: attempt.deadlineAt?.toISOString() ?? null,
      serverNow: now.toISOString(),
      submitted: !!attempt.submittedAt,
      assignment: !!loaded.assignment,
      questions: attempt.submittedAt
        ? []
        : inOrder(attempt, loaded.placed).map((p) => ({
            id: p.question.id,
            kind: p.question.kind,
            body: p.question.body,
            imageUrl: p.question.imageRef ? this.photos.url(p.question.imageRef) : null,
            points: p.placement.points,
            // Bodies only: whether a choice is right never leaves the server here.
            options: optionsInOrder(attempt, p).map((o) => ({ id: o.id, body: o.body })),
          })),
      answers: answers.map(answerOf),
    };
  }

  private async build(
    tx: Tx,
    attempt: ExamAttemptRow,
    loaded: Loaded,
    now: Date,
  ): Promise<AttemptResult> {
    const { exam, assignment } = loaded;
    const rows = assignment
      ? []
      : await this.attempts.attemptsOf(tx, attempt.examId, attempt.studentUserId);
    const revealed = assignment
      ? assignmentRevealed(assignment.dueAt, now)
      : isRevealed(
          exam,
          now,
          rows.some((r) => r.answersSeenAt),
        );
    // A questions assignment shows its mark with its right answers (D90).
    const hidden = !!assignment && !revealed;
    const answers = revealed
      ? new Map((await this.attempts.answersOf(tx, attempt.id)).map((a) => [a.questionId, a]))
      : new Map<string, AttemptAnswerRow>();
    return {
      id: attempt.id,
      examId: attempt.examId,
      title: loaded.found.item.title,
      number: attempt.number,
      submittedAt: attempt.submittedAt!.toISOString(),
      byTimer: attempt.byTimer,
      assignment: !!assignment,
      scoreHidden: hidden,
      score: hidden ? 0 : (attempt.score ?? 0),
      maxScore: attempt.maxScore ?? 0,
      pendingEssays: hidden ? 0 : attempt.pendingEssays,
      passPercent: assignment ? null : exam.passPercent,
      passed:
        hidden || assignment
          ? null
          : passState(
              attempt.score ?? 0,
              attempt.maxScore ?? 0,
              attempt.pendingEssays,
              exam.passPercent,
            ),
      revealed,
      revealAt: revealAtOf(exam, assignment, revealed),
      reveal: exam.reveal,
      canRequest: !assignment && !revealed && exam.reveal === 'ON_REQUEST',
      attemptsLeft:
        assignment || windowState(exam, now) === 'CLOSED'
          ? 0
          : Math.max(0, exam.maxAttempts - rows.length),
      questions: revealed
        ? inOrder(attempt, loaded.placed).map((p) => {
            const mine = answers.get(p.question.id);
            return {
              id: p.question.id,
              kind: p.question.kind,
              body: p.question.body,
              imageUrl: p.question.imageRef ? this.photos.url(p.question.imageRef) : null,
              points: p.placement.points,
              options: optionsInOrder(attempt, p).map((o) => ({
                id: o.id,
                body: o.body,
                isCorrect: o.isCorrect,
              })),
              answer: p.question.answer,
              explanation: p.question.explanation,
              mine: mine ? answerOf(mine) : null,
              // No saved answer: nothing earned.
              earned: mine ? mine.earned : 0,
              note: mine?.note ?? null,
            };
          })
        : [],
    };
  }
}

/** When hidden right answers will show: the due time, or the exam's closing time. */
function revealAtOf(
  exam: ExamRow,
  assignment: AssignmentRow | null,
  revealed: boolean,
): string | null {
  if (revealed) return null;
  if (assignment) return assignment.dueAt?.toISOString() ?? null;
  return exam.reveal !== 'NEVER' && exam.closesAt ? exam.closesAt.toISOString() : null;
}

/** Past the deadline and its grace: answers no longer count. */
function expired(attempt: ExamAttemptRow, now: Date): boolean {
  return (
    !!attempt.deadlineAt &&
    now.getTime() > attempt.deadlineAt.getTime() + ANSWER_GRACE_SECONDS * 1000
  );
}

/** The attempt's questions in its own order; ones the teacher deleted since are left out. */
function inOrder(attempt: ExamAttemptRow, placed: PlacedQuestion[]): PlacedQuestion[] {
  const byId = new Map(placed.map((p) => [p.question.id, p]));
  return attempt.questionOrder.flatMap((id) => byId.get(id) ?? []);
}

/** A question's options in the attempt's order; ones added since go last. */
function optionsInOrder(attempt: ExamAttemptRow, p: PlacedQuestion) {
  const order = attempt.optionOrder[p.question.id] ?? [];
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...p.options].sort(
    (a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length),
  );
}

/** Keeps only what fits each question; anything else is refused as invalid. */
function checked(
  answers: SaveAnswers['answers'],
  attempt: ExamAttemptRow,
  loaded: Loaded,
): AnswerInput[] {
  const questions = new Map(inOrder(attempt, loaded.placed).map((p) => [p.question.id, p]));
  return answers.map((a) => {
    const p = questions.get(a.questionId);
    const options = new Set(p?.options.map((o) => o.id));
    const unique = [...new Set(a.optionIds)];
    if (
      !p ||
      !unique.every((id) => options.has(id)) ||
      (p.question.kind === 'SINGLE' && unique.length > 1)
    ) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST);
    }
    const kind = p.question.kind;
    return {
      questionId: a.questionId,
      optionIds: kind === 'SINGLE' || kind === 'MULTIPLE' ? unique : [],
      answer: kind === 'TRUE_FALSE' ? a.answer : null,
      text: kind === 'ESSAY' ? a.text : '',
    };
  });
}

function answerOf(a: AttemptAnswerRow): AttemptAnswer {
  return { questionId: a.questionId, optionIds: a.optionIds, answer: a.answer, text: a.text ?? '' };
}

function summary(r: ExamAttemptRow, passPercent: number | null): AttemptSummary {
  return {
    id: r.id,
    number: r.number,
    startedAt: r.startedAt.toISOString(),
    submittedAt: r.submittedAt?.toISOString() ?? null,
    score: r.score,
    maxScore: r.maxScore,
    pendingEssays: r.pendingEssays,
    passed:
      r.submittedAt && r.score !== null && r.maxScore !== null
        ? passState(r.score, r.maxScore, r.pendingEssays, passPercent)
        : null,
  };
}
