import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AskAssistant,
  ASSISTANT_LIMITS,
  type AssistantReport,
  type ErrorCode,
  type LessonAssistant,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { type AiCost, settle } from '../../ai/application/ai-cost.js';
import { AiLedger, type AiRefusal } from '../../ai/application/ai-ledger.js';
import { HIDDEN, hidePeople } from '../../ai/domain/hide-people.js';
import { StudentWork } from '../../assessment/application/student-work.js';
import { LearningService } from '../../content/application/learning.service.js';
import { ContentRepository } from '../../content/infrastructure/content.repository.js';
import { AssistantLeave } from '../../family/application/assistant-leave.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { HelpService } from '../../support/application/help.service.js';
import { StudentFaqs } from '../../support/application/student-faqs.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { spotDanger } from '../domain/danger.js';
import { isExamLike } from '../domain/exam-like.js';
import { isHeld, namesTeam } from '../domain/held.js';
import type {
  AssistantConversationRow,
  AssistantQuestionRow,
} from '../infrastructure/assistant.schema.js';
import { AssistantRepository } from '../infrastructure/assistant.repository.js';
import { ConversationRepository } from '../infrastructure/conversation.repository.js';
import { toQuestion } from './conversation-view.js';
import { SafetyCases } from './safety-cases.js';
import {
  LESSON_EXPLAINER,
  type LessonBrief,
  type LessonExplainer,
  type LessonReply,
} from './lesson-explainer.port.js';

/** Also counts what failed, which the day's limit does not. */
const ASKS: RateLimit = { name: 'assistant-ask', limit: 20, windowSeconds: 3600 };

const REFUSED: Record<AiRefusal, ErrorCode> = {
  BUDGET: 'ASSISTANT_MONTH',
  MONTH: 'ASSISTANT_MONTH',
  OPEN: 'ASSISTANT_BUSY',
};

/** Letters of common questions sent with a lesson. */
const QUESTIONS_ROOM = 6000;
/** An answer longer than this is not shown. */
const ANSWER_MAX = 4000;

/** A lesson the student has open. */
type Place = Awaited<ReturnType<LearningService['open']>> & { slug: string; userId: string };

/**
 * The student's assistant on a lesson (M10.4b, D122). It answers only while everything holds: open
 * on the platform, on for the workspace, a parent's leave for a secondary student, not stopped for
 * them, a text on the lesson, and no exam under way. Every message is checked before it is
 * answered: first for plain words of danger here, then by the AI, whose words are dropped when it
 * sees a concern.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly learning: LearningService,
    private readonly content: ContentRepository,
    private readonly switches: AssistantRepository,
    private readonly repo: ConversationRepository,
    private readonly leave: AssistantLeave,
    private readonly work: StudentWork,
    private readonly faqs: StudentFaqs,
    private readonly help: HelpService,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly notifier: Notifier,
    private readonly limiter: RateLimiter,
    private readonly ledger: AiLedger,
    private readonly cases: SafetyCases,
    @Inject(LESSON_EXPLAINER) private readonly explainer: LessonExplainer | null,
  ) {}

  async read(slug: string, lessonId: string): Promise<LessonAssistant> {
    // Nothing is looked up, and no lesson refused, while the platform keeps it closed.
    if (!this.explainer || !this.ledger.assistantOpen) return hidden('HIDDEN');
    const place = await this.place(slug, lessonId);
    return this.inScope(place, (tx) => this.state(tx, place));
  }

  async ask(slug: string, lessonId: string, input: AskAssistant): Promise<LessonAssistant> {
    const { explainer } = this;
    if (!explainer || !this.ledger.assistantOpen) throw refused('ASSISTANT_CLOSED');
    const place = await this.place(slug, lessonId);
    const { workspaceId, userId } = place;
    await this.limiter.hit(ASKS, userId);

    const danger = spotDanger(input.body);
    const faqs = danger ? [] : await this.faqs.list(slug, { lessonId });
    const { brief, conversation } = await this.inScope(place, async (tx) => {
      await this.checkOpen(tx, place);
      const conversation = await this.conversation(tx, place, input.conversationId);
      // Words of danger are heard at any count, and go nowhere.
      if (danger) return { conversation, brief: null };
      if (conversation && conversation.questionCount >= ASSISTANT_LIMITS.perConversation) {
        throw refused('ASSISTANT_ENDED');
      }
      if ((await this.repo.askedToday(tx, userId)) >= ASSISTANT_LIMITS.perDay) {
        throw refused('ASSISTANT_DAY', { limit: ASSISTANT_LIMITS.perDay });
      }
      return { conversation, brief: await this.brief(tx, place, input.body, conversation, faqs) };
    });
    if (!brief) {
      return this.save(place, input.body, conversation, false, {
        about: 'CONCERN',
        concern: danger!,
        // Our list hears the words, not whom they are about.
        who: danger === 'SELF_HARM' ? 'NOBODY' : 'UNCLEAR',
      });
    }

    const run = await this.ledger.reserve({
      workspaceId,
      feature: 'ASSISTANT',
      subject: userId,
      model: explainer.model,
      costMicros: explainer.ceiling(brief),
      perMonth: ASSISTANT_LIMITS.perMonth,
    });
    if ('refused' in run) throw refused(REFUSED[run.refused]);

    const { answer: outcome, usage, ...result } = await settle(explainer.explain(brief));
    const reply = outcome && readable(outcome.reply);
    const error = result.error ?? (reply ? null : 'unusable');
    // The cost is kept whatever came back.
    await this.finish(place, run.id, usage, error);
    if (!reply) {
      this.logger.warn(`Explaining a lesson failed (${run.id}): ${error}`);
      throw new AppError('ASSISTANT_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return this.save(place, input.body, conversation, brief.examLike, reply);
  }

  /** An answer reported as wrong or unsuitable: whoever reads the conversations is told. */
  async report(slug: string, lessonId: string, id: string, report: AssistantReport): Promise<void> {
    const place = await this.place(slug, lessonId);
    await this.inScope(place, async (tx) => {
      const question = await this.own(tx, place, id);
      if (question.outcome !== 'ANSWERED' || question.reported === report) return;
      await this.repo.report(tx, id, report);
      // One kept from the team is not pointed at.
      const conversation = await this.repo.find(tx, question.conversationId);
      if (question.reported || conversation?.held) return;
      await this.notifier.notifyTeam(tx, place.workspaceId, 'support.ticket.reply', {
        kind: 'ASSISTANT_REPORTED',
        link: `/w/{slug}/help/assistant/${question.conversationId}`,
        groupKey: 'assistant-reported',
      });
    });
  }

  /** The question goes to the team as a help request, in the student's own words. */
  async pass(slug: string, lessonId: string, id: string): Promise<{ ticketId: string }> {
    const place = await this.place(slug, lessonId);
    const question = await this.inScope(place, (tx) => this.own(tx, place, id));
    if (question.ticketId) return { ticketId: question.ticketId };
    const ticket = await this.help.ask(slug, { kind: 'LESSON', lessonId, body: question.body });
    await this.inScope(place, (tx) => this.repo.passed(tx, id, ticket.id));
    return { ticketId: ticket.id };
  }

  // ---- Helpers ----

  private async place(slug: string, lessonId: string): Promise<Place> {
    return { ...(await this.learning.open(slug, lessonId)), slug, userId: currentUserId() };
  }

  private inScope<T>(place: Place, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, {
      workspaceId: place.workspaceId,
      userId: place.userId,
    });
  }

  private async stateOf(tx: Tx, place: Place): Promise<LessonAssistant['state']> {
    const { workspaceId, userId, lesson, staff } = place;
    if (
      staff ||
      !(await this.ledger.isOn(tx, workspaceId, 'ASSISTANT')) ||
      (await this.switches.isStopped(tx, workspaceId, userId)) ||
      !(await this.content.lessonText(tx, lesson.id))
    ) {
      return 'HIDDEN';
    }
    const { gradeFits, consent } = await this.leave.of(tx, userId);
    if (!gradeFits) return 'HIDDEN';
    if (!consent) return 'NEEDS_PARENT';
    return (await this.work.inExam(tx, workspaceId, userId)) ? 'EXAM' : 'OPEN';
  }

  private async state(tx: Tx, place: Place): Promise<LessonAssistant> {
    const state = await this.stateOf(tx, place);
    if (state !== 'OPEN') return hidden(state);
    const { workspaceId, userId, lesson } = place;
    const latest = await this.repo.latest(tx, workspaceId, userId, lesson.id);
    return {
      state,
      leftToday: Math.max(0, ASSISTANT_LIMITS.perDay - (await this.repo.askedToday(tx, userId))),
      conversation: latest
        ? {
            id: latest.id,
            concern: latest.concern,
            ownerTold: !!latest.concern && !latest.held,
            questions: (await this.repo.questions(tx, latest.id)).map(toQuestion),
          }
        : null,
    };
  }

  private async checkOpen(tx: Tx, place: Place): Promise<void> {
    const state = await this.stateOf(tx, place);
    if (state === 'EXAM') throw refused('ASSISTANT_EXAM');
    if (state !== 'OPEN') throw refused('ASSISTANT_CLOSED');
  }

  /** The one it continues; undefined to start a new one. */
  private async conversation(
    tx: Tx,
    place: Place,
    id: string | null,
  ): Promise<AssistantConversationRow | undefined> {
    if (!id) return undefined;
    const row = await this.repo.find(tx, id);
    if (!row || row.studentUserId !== place.userId || row.lessonId !== place.lesson.id) {
      throw new AppError('ASSISTANT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    if (row.concern) throw refused('ASSISTANT_ENDED');
    return row;
  }

  private async own(tx: Tx, place: Place, id: string): Promise<AssistantQuestionRow> {
    const row = await this.repo.question(tx, id);
    const conversation = row && (await this.repo.find(tx, row.conversationId));
    if (row?.studentUserId !== place.userId || conversation?.lessonId !== place.lesson.id) {
      throw new AppError('ASSISTANT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return row;
  }

  private async brief(
    tx: Tx,
    place: Place,
    asked: string,
    conversation: AssistantConversationRow | undefined,
    faqs: { question: string; answer: string }[],
  ): Promise<LessonBrief> {
    const { workspaceId, userId, course, lesson } = place;
    const before = conversation ? await this.repo.questions(tx, conversation.id) : [];
    const people = await this.accounts.findMany(tx, [userId, ...(await this.team.memberIds(tx))]);
    const names = [...people.values()].map((p) => p.fullName);
    const said = (text: string) => hidePeople(text, names);
    // Names stay in what the team published: a lesson may be about a person called the same.
    const published = (text: string) => hidePeople(text, []);
    const text = await this.content.lessonText(tx, lesson.id);
    let room = QUESTIONS_ROOM;
    return {
      course: published(course.title),
      lesson: published(lesson.title),
      text: published(text?.body ?? ''),
      questions: faqs
        .filter((f) => (room -= f.question.length + f.answer.length) >= 0)
        .map((f) => ({ question: published(f.question), answer: published(f.answer) })),
      talk: before.map((q) => ({
        question: said(q.body),
        answer: [q.answer, q.added].filter(Boolean).join('\n\n'),
      })),
      asked: said(asked),
      examLike:
        before.some((q) => q.examLike) ||
        isExamLike(asked, await this.work.hiddenQuestions(tx, workspaceId, userId)),
    };
  }

  private finish(
    place: Place,
    runId: string,
    usage: AiCost | null,
    error: string | null,
  ): Promise<void> {
    return this.inScope(place, (tx) =>
      this.ledger.update(tx, runId, {
        state: error ? 'FAILED' : 'DONE',
        ...usage,
        results: error ? 0 : 1,
        error,
        finishedAt: new Date(),
      }),
    );
  }

  private async save(
    place: Place,
    body: string,
    before: AssistantConversationRow | undefined,
    examLike: boolean,
    reply: LessonReply,
  ): Promise<LessonAssistant> {
    const { workspaceId, userId, course, lesson } = place;
    const { closed, state } = await this.inScope(place, async (tx) => {
      // Deleted meanwhile, or closed by a message sent beside this one: it starts a new one.
      const still = before && (await this.repo.lock(tx, before.id));
      const conversation =
        still && !still.concern
          ? still
          : await this.repo.start(tx, {
              workspaceId,
              studentUserId: userId,
              courseId: course.id,
              lessonId: lesson.id,
              courseTitle: course.title,
              lessonTitle: lesson.title,
            });
      const concern = reply.about === 'CONCERN' ? reply.concern : null;
      const held =
        reply.about === 'CONCERN' &&
        isHeld(reply.concern, reply.who, await this.speaksOfTeam(tx, still, body));
      await this.repo.add(
        tx,
        {
          workspaceId,
          conversationId: conversation.id,
          studentUserId: userId,
          body,
          examLike,
          outcome: reply.about === 'LESSON' ? 'ANSWERED' : reply.about,
          answer: reply.about === 'LESSON' ? reply.answer : '',
          added: reply.about === 'LESSON' ? reply.added : '',
        },
        concern && { concern, held },
      );
      if (concern && !held) await this.cases.tellOwner(tx, workspaceId, conversation.id);
      return { closed: concern ? conversation.id : null, state: await this.state(tx, place) };
    });
    if (closed) this.cases.tell(closed);
    return state;
  }

  /** The teacher or the team come up in what the student wrote so far. */
  private async speaksOfTeam(
    tx: Tx,
    conversation: AssistantConversationRow | undefined,
    body: string,
  ): Promise<boolean> {
    const before = conversation ? await this.repo.questions(tx, conversation.id) : [];
    const people = await this.accounts.findMany(tx, await this.team.memberIds(tx));
    return namesTeam(
      [body, ...before.map((q) => q.body)].join('\n'),
      [...people.values()].map((p) => p.fullName),
    );
  }
}

const hidden = (state: LessonAssistant['state']): LessonAssistant => ({
  state,
  leftToday: 0,
  conversation: null,
});

const refused = (code: ErrorCode, extensions?: Record<string, unknown>) =>
  new AppError(code, HttpStatus.CONFLICT, extensions && { extensions });

/** Without links, numbers to call and the marks of what was taken out. */
const clean = (text: string) =>
  hidePeople(text, [])
    .replaceAll(HIDDEN.name, '')
    .replaceAll(HIDDEN.contact, '')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

/** The reply as the student sees it, or null when there is nothing to show. */
function readable(reply: LessonReply): LessonReply | null {
  if (reply.about !== 'LESSON') return reply;
  const answer = clean(reply.answer);
  const added = clean(reply.added);
  const length = answer.length + added.length;
  return length > 0 && length <= ANSWER_MAX ? { about: 'LESSON', answer, added } : null;
}
