import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  cairoToday,
  type ErrorCode,
  type Locale,
  PERFORMANCE_LIMITS,
  type PerformanceFacts,
  type StudentPerformance,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { type AiCost, AiNotSent, NO_COST } from '../../ai/application/ai-cost.js';
import { AiLedger, type AiRefusal } from '../../ai/application/ai-ledger.js';
import { hidePeople } from '../../ai/domain/hide-people.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { StudentWork } from '../../assessment/application/student-work.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { LiveSignals } from '../../live/application/live-signals.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import {
  averageOf,
  factsKey,
  keepsToNumbers,
  type SummaryWords,
  tidyWords,
  topicsOf,
  trendOf,
} from '../domain/performance.js';
import { SummaryRepository } from '../infrastructure/summary.repository.js';
import {
  factsText,
  SUMMARY_WRITER,
  type SummaryBrief,
  type SummaryOutcome,
  type SummaryWriter,
} from './summary-writer.port.js';

const REFUSED: Record<AiRefusal, ErrorCode> = {
  BUDGET: 'AI_LIMIT',
  MONTH: 'SUMMARY_LIMIT',
  OPEN: 'SUMMARY_RUNNING',
};

/**
 * A student's performance in one course (M10.2, D120), for the team: the facts, and the summary
 * AI writes from them when somebody asks. Runs in the workspace route's scope; the controller
 * checks `students.view` and `assessment.result.view`.
 */
@Injectable()
export class PerformanceService {
  private readonly logger = new Logger(PerformanceService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessLookup,
    private readonly work: StudentWork,
    private readonly signals: MarkSignals,
    private readonly study: StudySignals,
    private readonly live: LiveSignals,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly summaries: SummaryRepository,
    private readonly ledger: AiLedger,
    private readonly audit: AuditLogWriter,
    @Inject(SUMMARY_WRITER) private readonly writer: SummaryWriter | null,
  ) {}

  async view(studentId: string, courseId: string): Promise<StudentPerformance> {
    return this.database.transaction(async (tx) => {
      const { facts } = await this.facts(tx, studentId, courseId);
      return this.answer(tx, studentId, courseId, facts);
    });
  }

  /** Has AI write a summary, in place of the one before. */
  async write(studentId: string, courseId: string, locale: Locale): Promise<StudentPerformance> {
    const { workspaceId, userId } = actingMember();
    const { writer } = this;
    if (!writer) throw refused('AI_UNAVAILABLE');
    const { facts, brief } = await this.database.transaction(async (tx) => {
      if (!(await this.ledger.isOn(tx, workspaceId, 'SUMMARY'))) throw refused('AI_UNAVAILABLE');
      const found = await this.facts(tx, studentId, courseId);
      if (found.facts.marks.length < PERFORMANCE_LIMITS.marks) throw refused('SUMMARY_TOO_EARLY');
      const last = await this.summaries.find(tx, workspaceId, studentId, courseId);
      if (last?.factsKey === factsKey(found.facts)) throw refused('SUMMARY_UP_TO_DATE');
      return { ...found, brief: await this.brief(tx, studentId, locale, found) };
    });

    const run = await this.ledger.reserve({
      workspaceId,
      feature: 'SUMMARY',
      subject: `${studentId}:${courseId}`,
      model: writer.model,
      costMicros: writer.ceiling(brief),
      perMonth: PERFORMANCE_LIMITS.summariesPerMonth,
    });
    if ('refused' in run) {
      throw refused(REFUSED[run.refused], { limit: PERFORMANCE_LIMITS.summariesPerMonth });
    }

    const { words, error, usage } = await this.ask(writer, brief);
    // The cost is kept whatever came back.
    await this.database.transaction((tx) =>
      this.ledger.update(tx, run.id, {
        state: words ? 'DONE' : 'FAILED',
        ...usage,
        results: words ? 1 : 0,
        error,
        finishedAt: new Date(),
      }),
    );
    if (!words) {
      this.logger.warn(`A student's summary failed (${run.id}): ${error}`);
      throw new AppError('SUMMARY_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return this.database.transaction(async (tx) => {
      await this.summaries.save(tx, {
        workspaceId,
        studentUserId: studentId,
        courseId,
        words,
        factsKey: factsKey(facts),
        byUserId: userId,
        writtenAt: new Date(),
      });
      await this.audit.record(tx, {
        action: 'students.summary.write',
        entityType: 'student',
        entityId: studentId,
      });
      return this.answer(tx, studentId, courseId, facts);
    });
  }

  /** The owner alone decides whether students' marks go to an AI provider. */
  async turn(enabled: boolean): Promise<void> {
    const { workspaceId, userId, permissions } = actingMember();
    if (!permissions.includes('ownership.transfer')) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    }
    if (enabled && !this.writer) throw refused('AI_UNAVAILABLE');
    await this.database.transaction(async (tx) => {
      if ((await this.ledger.isOn(tx, workspaceId, 'SUMMARY')) === enabled) return;
      await this.ledger.turn(tx, workspaceId, 'SUMMARY', enabled, userId);
      await this.audit.record(tx, {
        action: enabled ? 'students.summary.ai_on' : 'students.summary.ai_off',
        entityType: 'workspace',
        entityId: workspaceId,
      });
    });
  }

  /** What AI wrote if it can be shown, why not otherwise, and what it cost (null: not known). */
  private async ask(
    writer: SummaryWriter,
    brief: SummaryBrief,
  ): Promise<{ words: SummaryWords | null; error: string | null; usage: AiCost | null }> {
    let outcome: SummaryOutcome;
    try {
      outcome = await writer.write(brief);
    } catch (error) {
      if (error instanceof AiNotSent) return { words: null, error: error.message, usage: NO_COST };
      // The line broke: it may have been written, so the most it can cost stays counted.
      return { words: null, error: error instanceof Error ? error.name : 'unknown', usage: null };
    }
    const { usage } = outcome;
    if (outcome.state === 'FAILED') return { words: null, error: outcome.reason, usage };
    const words = tidyWords(outcome.words);
    if (!words) return { words: null, error: 'wrong_length', usage };
    if (!keepsToNumbers(words, factsText(brief))) {
      return { words: null, error: 'unknown_number', usage };
    }
    return { words, error: null, usage };
  }

  private async facts(
    tx: Tx,
    studentId: string,
    courseId: string,
  ): Promise<{ facts: PerformanceFacts; course: string }> {
    // Somebody of the team who is also a student here does not read what is kept from students.
    if (studentId === actingMember().userId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    }
    const grants = (await this.access.studentGrants(tx, studentId)).filter(
      (g) => g.target.kind === 'COURSE' && g.target.id === courseId,
    );
    if (grants.length === 0) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    const since = new Date(Math.min(...grants.map((g) => Date.parse(g.createdAt))));
    const marks = (await this.work.marks(tx, studentId, courseId)).map((m) => ({
      ...m,
      percent: Math.round((m.score / m.max) * 100),
      at: m.at.toISOString(),
    }));
    const lost = await this.work.lost(
      tx,
      studentId,
      marks.map((m) => m.itemId),
    );
    const missed = await this.signals.missed(tx, [{ studentUserId: studentId, courseId, since }]);
    const progress = (await this.study.progress(tx, studentId, [courseId])).get(courseId);
    return {
      course: grants[0].target.title,
      facts: {
        marks,
        average: averageOf(marks),
        trend: trendOf(marks),
        lost: lost.slice(0, PERFORMANCE_LIMITS.lost),
        topics: topicsOf(lost),
        missed: missed.map((m) => m.title),
        lessons: { out: progress?.lessons ?? 0, finished: progress?.finished ?? 0 },
        lastWatchedAt: progress?.lastAt?.toISOString() ?? null,
        live: await this.live.attendance(tx, studentId, courseId, since),
      },
    };
  }

  /** The facts without who anybody is, also where a title or a question names them. */
  private async brief(
    tx: Tx,
    studentId: string,
    locale: Locale,
    { facts, course }: { facts: PerformanceFacts; course: string },
  ): Promise<SummaryBrief> {
    const people = await this.accounts.findMany(tx, [
      studentId,
      ...(await this.team.memberIds(tx)),
    ]);
    const names = [...people.values()].map((p) => p.fullName);
    const clean = (text: string) => hidePeople(text, names);
    return {
      locale,
      course: clean(course),
      today: cairoToday(),
      facts: {
        ...facts,
        marks: facts.marks.map((m) => ({ ...m, title: clean(m.title) })),
        lost: facts.lost.map((q) => ({
          ...q,
          itemTitle: clean(q.itemTitle),
          question: clean(q.question),
          topic: q.topic && clean(q.topic),
        })),
        topics: facts.topics.map((t) => ({ ...t, topic: clean(t.topic) })),
        missed: facts.missed.map(clean),
      },
    };
  }

  private async answer(
    tx: Tx,
    studentId: string,
    courseId: string,
    facts: PerformanceFacts,
  ): Promise<StudentPerformance> {
    const { workspaceId } = actingMember();
    const row = await this.summaries.find(tx, workspaceId, studentId, courseId);
    const by = row && (await this.accounts.find(tx, row.byUserId));
    const used = await this.ledger.usedThisMonth(tx, workspaceId, 'SUMMARY');
    return {
      facts,
      summary: row
        ? {
            ...row.words,
            writtenAt: row.writtenAt.toISOString(),
            by: by?.fullName ?? '',
            outdated: row.factsKey !== factsKey(facts),
          }
        : null,
      ai: {
        available: !!this.writer,
        enabled: !!this.writer && (await this.ledger.isOn(tx, workspaceId, 'SUMMARY')),
        left: Math.max(0, PERFORMANCE_LIMITS.summariesPerMonth - used),
      },
    };
  }
}

const refused = (code: ErrorCode, extensions?: Record<string, unknown>) =>
  new AppError(code, HttpStatus.CONFLICT, extensions && { extensions });
