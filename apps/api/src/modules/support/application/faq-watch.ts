import { Inject, Injectable, Logger } from '@nestjs/common';
import { cairoToday, FAQ_LIMITS } from '@edu/shared';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { hidePeople, isOpenPlace, readDrafts, trimTalk } from '../domain/faq.js';
import { enoughToRead, FaqRepository, readSince } from '../infrastructure/faq.repository.js';
import type { AiUsageRow, TicketRow } from '../infrastructure/support.schema.js';
import {
  FAQ_DRAFTER,
  type FaqBrief,
  type FaqDrafter,
  FaqNotSent,
  type FaqOutcome,
  type FaqUsage,
} from './faq-drafter.port.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Requests in one run (D119). */
const PER_RUN = 300;
/** Questions the AI is told about, so it does not draft them again. */
const KNOWN = 200;
/** The provider answers within a day; after this the run is given up. */
const GIVE_UP = 2 * DAY;
/** A failed run is tried again sooner than the weekly one. */
const RETRY = DAY;
/** A little under a week, so the hour of the day does not move on each time. */
const WEEKLY = 7 * DAY - HOUR;

/**
 * Run by the worker every hour (M10.1, D119): collects the drafts AI finished, then sends the
 * newly answered help requests of the workspaces that turned it on, once a week each and within
 * the month's limit for everybody. A run is saved before it is sent, never inside the
 * transaction; one cut off by a crash is not sent again until the next day.
 */
@Injectable()
export class FaqWatch {
  private readonly logger = new Logger(FaqWatch.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FaqRepository,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly notifier: Notifier,
    @Inject(FAQ_DRAFTER) private readonly drafter: FaqDrafter | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Returns how many runs were sent or finished. */
  async run(now = new Date()): Promise<number> {
    if (!this.drafter) return 0;
    return (await this.collect(this.drafter, now)) + (await this.send(this.drafter, now));
  }

  private async collect(drafter: FaqDrafter, now: Date): Promise<number> {
    const open = await this.database.transaction((tx) => this.repo.openRuns(tx), {
      platformAdmin: true,
    });
    let finished = 0;
    for (const run of open) {
      const age = now.getTime() - run.createdAt.getTime();
      const spent = { inputTokens: 0, outputTokens: 0, costMicros: run.costMicros };
      let outcome: FaqOutcome;
      if (!run.providerRef) {
        // Cut off while sending. It may have gone out, so its cost stays counted.
        if (age < HOUR) continue;
        outcome = { state: 'FAILED', reason: 'cut_off', usage: spent };
      } else {
        try {
          outcome = await drafter.collect(run.providerRef);
        } catch (error) {
          this.logger.warn(`Collecting ${run.id} failed: ${reasonOf(error)}`);
          outcome = { state: 'WAITING' };
        }
        if (outcome.state === 'WAITING') {
          if (age < GIVE_UP) continue;
          outcome = { state: 'FAILED', reason: 'no_answer', usage: spent };
        }
      }
      try {
        await this.finish(run, outcome, now);
        finished++;
      } catch (error) {
        // The others go on; this one is collected again in an hour.
        this.logger.error(`Saving ${run.id} failed: ${reasonOf(error)}`);
      }
    }
    return finished;
  }

  private async finish(
    run: AiUsageRow,
    outcome: Exclude<FaqOutcome, { state: 'WAITING' }>,
    now: Date,
  ): Promise<void> {
    const { workspaceId } = run;
    if (outcome.state === 'FAILED') {
      this.logger.warn(`Drafting common questions failed (${run.id}): ${outcome.reason}`);
    }
    await this.database.transaction(
      async (tx) => {
        const row = await this.repo.lockRun(tx, run.id);
        if (!row || row.finishedAt) return;
        const close = (usage: FaqUsage, results = 0, error: string | null = null) =>
          this.repo.updateRun(tx, run.id, {
            state: error === null ? 'DONE' : 'FAILED',
            ...usage,
            results,
            error,
            finishedAt: now,
          });
        if (outcome.state === 'FAILED') {
          await close(outcome.usage, 0, outcome.reason.slice(0, 100));
          return;
        }
        // Turned off meanwhile: what came back is not kept.
        if (!(await this.repo.aiOn(tx, workspaceId))) {
          await close(outcome.usage);
          return;
        }
        const tickets = await this.repo.ticketsByIds(tx, run.ticketIds);
        const byId = new Map(tickets.map((t) => [t.id, t]));
        // Numbers must stay as they were sent, so a request that is gone keeps its place.
        const sent = run.ticketIds.map((id) => ({
          id,
          about: byId.get(id)?.about ?? { kind: 'LESSON' as const, courseId: '', lessonId: id },
        }));
        const drafts = readDrafts(outcome.groups, sent).filter((d) => d.courseId);
        const places = await this.repo.places(
          tx,
          drafts.map((d) => d.courseId),
          drafts.flatMap((d) => (d.itemId ? [d.itemId] : [])),
        );
        await this.repo.lockWorkspace(tx, workspaceId);
        let room = FAQ_LIMITS.perWorkspace - (await this.repo.kept(tx, workspaceId));
        let kept = 0;
        for (const draft of drafts) {
          if (room <= 0) break;
          if (!places.courses.has(draft.courseId)) continue;
          const kind = draft.itemId ? places.items.get(draft.itemId) : undefined;
          const about = byId.get(draft.ticketIds[0])!.about!;
          // An exam deleted meanwhile takes its question along; a lesson leaves it to the course.
          if (about.kind !== 'LESSON' && (!kind || isOpenPlace({ kind }))) continue;
          await this.repo.insert(
            tx,
            {
              workspaceId,
              courseId: draft.courseId,
              lessonId: kind ? draft.itemId : null,
              status: 'DRAFT',
              question: draft.question,
              answer: draft.answer,
              byAi: true,
              gap: draft.gap,
            },
            draft.ticketIds,
          );
          room--;
          kept++;
        }
        await this.repo.markRead(tx, run.ticketIds);
        await close(outcome.usage, kept);
        if (kept > 0) {
          await this.notifier.notifyTeam(tx, workspaceId, 'support.ticket.assign', {
            kind: 'FAQ_DRAFTS',
            link: '/w/{slug}/help/faqs?status=DRAFT',
            groupKey: 'faq-drafts',
            count: kept,
          });
        }
      },
      { workspaceId },
    );
  }

  private async send(drafter: FaqDrafter, now: Date): Promise<number> {
    const due = await this.database.transaction(
      (tx) =>
        this.repo.due(tx, {
          done: new Date(now.getTime() - WEEKLY),
          failed: new Date(now.getTime() - RETRY),
        }),
      { platformAdmin: true },
    );
    let sent = 0;
    for (const workspaceId of due) {
      const prepared = await this.prepare(workspaceId, now);
      if (!prepared) continue;
      const ceiling = drafter.ceiling(prepared.brief);
      if (!(await this.affordable(ceiling, now))) {
        this.logger.warn(
          `AI has reached its limit of $${this.env.AI_MONTHLY_LIMIT_USD} for this month; drafting waits.`,
        );
        break;
      }
      const run = await this.database.transaction(
        (tx) =>
          this.repo.startRun(tx, {
            workspaceId,
            model: drafter.model,
            ticketIds: prepared.ticketIds,
            costMicros: ceiling,
          }),
        { workspaceId },
      );
      try {
        const ref = await drafter.send(prepared.brief);
        await this.database.transaction(
          (tx) => this.repo.updateRun(tx, run, { state: 'SENT', providerRef: ref }),
          { workspaceId },
        );
        sent++;
      } catch (error) {
        this.logger.error(`Sending help requests to AI failed (${run}): ${reasonOf(error)}`);
        if (error instanceof FaqNotSent) {
          await this.database.transaction(
            (tx) =>
              this.repo.updateRun(tx, run, {
                state: 'FAILED',
                costMicros: 0,
                error: error.message.slice(0, 100),
                finishedAt: now,
              }),
            { workspaceId },
          );
        }
        // The provider refuses or is down: the others would meet the same.
        break;
      }
    }
    return sent;
  }

  private async affordable(ceiling: number, now: Date): Promise<boolean> {
    const month = new Date(`${cairoToday(now).slice(0, 7)}-01T00:00:00+02:00`);
    const spent = await this.database.transaction((tx) => this.repo.spent(tx, month), {
      platformAdmin: true,
    });
    return spent + ceiling <= this.env.AI_MONTHLY_LIMIT_USD * 1_000_000;
  }

  /** Reads what a run sends, without who the people are; null when there is too little new. */
  private prepare(
    workspaceId: string,
    now: Date,
  ): Promise<{ brief: FaqBrief; ticketIds: string[] } | null> {
    return this.database.transaction(
      async (tx) => {
        const since = readSince(now);
        if (!enoughToRead(await this.repo.unread(tx, workspaceId, since))) return null;
        const tickets = await this.repo.toRead(tx, workspaceId, since, PER_RUN);
        const messages = await this.repo.talk(
          tx,
          tickets.map((t) => t.id),
        );
        // The whole team: students name their teacher whoever answered.
        const team = await this.team.memberIds(tx);
        const people = await this.accounts.findMany(tx, [
          ...team,
          ...tickets.map((t) => t.studentUserId),
          ...messages.map((m) => m.authorUserId),
        ]);
        const byTicket = new Map<string, typeof messages>();
        for (const m of messages) {
          const talk = byTicket.get(m.ticketId);
          if (talk) talk.push(m);
          else byTicket.set(m.ticketId, [m]);
        }
        const namesOf = (ids: string[]) => ids.flatMap((id) => people.get(id)?.fullName ?? []);
        const teamNames = namesOf(team);
        const title = (text: string) => hidePeople(text, teamNames);
        const courses = new Map(tickets.map((t) => [t.about!.courseId, t.about!.courseTitle]));
        const known = await this.repo.known(tx, [...courses.keys()], KNOWN);
        const request = (t: TicketRow) => {
          const talk = byTicket.get(t.id) ?? [];
          const names = [
            ...teamNames,
            ...namesOf([t.studentUserId, ...talk.map((m) => m.authorUserId)]),
          ];
          return {
            course: title(t.about!.courseTitle),
            about: title(t.about!.title),
            talk: trimTalk(
              talk.map((m) => ({ fromTeam: m.fromTeam, body: hidePeople(m.body, names) })),
            ),
          };
        };
        return {
          brief: {
            requests: tickets.map(request),
            known: known.map((k) => ({
              course: title(courses.get(k.courseId)!),
              question: title(k.question),
            })),
          },
          ticketIds: tickets.map((t) => t.id),
        };
      },
      { workspaceId },
    );
  }
}

/** For the log: the kind of failure, never what was sent. */
const reasonOf = (error: unknown) =>
  error instanceof FaqNotSent ? error.message : error instanceof Error ? error.name : 'unknown';
