import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { HelpAbout, HelpEvent, HelpEventKind, HelpMessage, HelpStatus } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Icon, type IconName } from '../../shared/ui/icon';

/** What a request is about: the lesson or exam, and the question with both answers. */
@Component({
  selector: 'app-help-about',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'flex flex-col gap-3 rounded-row bg-row p-4' },
  template: `
    @let a = about();
    <div class="flex items-start gap-3">
      <span
        class="flex size-9 flex-none items-center justify-center rounded-full bg-card text-muted"
      >
        <app-icon [name]="a.kind === 'LESSON' ? 'film' : 'exam'" [size]="16" />
      </span>
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="text-tag text-muted"
          >{{ 'help.about.' + a.kind | transloco }} · <bdi>{{ a.courseTitle }}</bdi></span
        >
        <span class="text-caption font-semibold break-words"
          ><bdi>{{ a.title }}</bdi></span
        >
      </div>
    </div>
    @if (a.question; as q) {
      <div class="flex flex-col gap-2 border-t border-line pt-3">
        <span class="text-tag font-semibold text-muted">
          {{ 'exams.questionN' | transloco: { n: (q.number | lxNumber) } }}
          @if (q.earned !== null) {
            · <span class="num">{{ q.earned | lxNumber }} / {{ q.points | lxNumber }}</span>
          }
        </span>
        <p class="m-0 text-caption whitespace-pre-line">
          <bdi>{{ q.body }}</bdi>
        </p>
        <dl class="m-0 grid gap-1.5 text-caption sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt class="text-muted">{{ 'help.mine' | transloco }}</dt>
          <dd class="m-0 whitespace-pre-line">
            <bdi>{{ words(a, q.mine) ?? ('exams.take.noAnswer' | transloco) }}</bdi>
          </dd>
          @if (q.right !== null) {
            <dt class="text-muted">{{ 'help.right' | transloco }}</dt>
            <dd class="m-0 font-medium text-positive">
              <bdi>{{ words(a, q.right) }}</bdi>
            </dd>
          }
        </dl>
      </div>
    }
  `,
})
export class HelpAboutCard {
  readonly about = input.required<HelpAbout>();
  private readonly transloco = inject(TranslocoService);

  /** True or false questions keep `true` / `false`: put them in words. */
  protected words(a: HelpAbout, value: string | null): string | null {
    if (value === null) return null;
    if (a.question?.kind !== 'TRUE_FALSE') return value;
    return this.transloco.translate(value === 'true' ? 'exams.true' : 'exams.false');
  }
}

/** A message as the conversation shows it; `pending` while it is on its way. */
export interface ChatMessage extends HelpMessage {
  pending?: boolean;
  /** The picture's local preview while it is on its way. */
  localPicture?: string;
}

/** Messages by one side within this many minutes sit together under one name. */
const RUN_MINUTES = 5;

type Day = { key: string } | { text: string } | null;

interface MessageRow {
  type: 'message';
  id: string;
  m: ChatMessage;
  mine: boolean;
  /** A day separator above this message: a translation key (today, yesterday) or a date. */
  day: Day;
  /** The first of a run: the name shows above it. */
  first: boolean;
  /** The last of a run: its corner points to its side. */
  last: boolean;
}

interface EventRow {
  type: 'event';
  id: string;
  e: HelpEvent;
  day: Day;
  /** The translation key of the line. */
  key: string;
}

type Row = MessageRow | EventRow;

/**
 * The messages of a request as a conversation, oldest first: the reader's on the end side, the
 * other side's on the start side, a separator between days, the name once per run, the team's
 * notes marked as such, history lines between them (M4.3b), and pictures loaded on demand through
 * short-lived addresses.
 */
@Component({
  selector: 'app-help-thread',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  host: { class: 'flex flex-col' },
  template: `
    @for (row of rows(); track row.id) {
      @if (row.day; as day) {
        <div class="my-3 flex justify-center first:mt-0">
          <span class="rounded-full bg-row px-3 py-1 text-tag text-muted">{{
            'key' in day ? (day.key | transloco) : day.text
          }}</span>
        </div>
      }
      @if (row.type === 'event') {
        <p
          class="m-0 mt-3 flex items-center justify-center gap-1.5 text-center text-tag text-muted"
        >
          <app-icon [name]="eventIcon(row.e.kind)" [size]="12" />
          <span
            >{{ row.key | transloco: { actor: iso(row.e.actor), target: iso(row.e.target) } }} ·
            <time class="num" [attr.datetime]="row.e.at">{{ time(row.e.at) }}</time></span
          >
        </p>
      } @else {
        <article
          class="flex max-w-[82%] flex-col gap-1 sm:max-w-[70%]"
          [class]="
            (row.mine ? 'items-end self-end' : 'items-start self-start') +
            (row.first ? ' mt-3' : ' mt-1')
          "
        >
          @if (row.first && (row.m.internal || showName(row))) {
            <span class="flex items-center gap-1 px-3 text-tag text-muted">
              @if (row.m.internal) {
                <app-icon name="lock" [size]="11" />
              }
              <bdi class="font-semibold">{{ row.m.author }}</bdi>
              @if (row.m.internal) {
                · {{ 'help.note.label' | transloco }}
              } @else if (row.m.fromPlatform) {
                @if (row.m.author) {
                  ·
                }
                {{ 'complaints.platform' | transloco }}
              } @else if (row.m.fromTeam && side() !== 'team') {
                · {{ 'help.team' | transloco }}
              }
            </span>
          }
          <div
            class="flex flex-col gap-2 rounded-[20px] px-3.5 py-2.5"
            [class]="bubble(row)"
            [class.opacity-70]="row.m.pending"
          >
            @if (row.m.hasPicture) {
              @if (row.m.localPicture ?? urls()[row.m.id]; as src) {
                <a [href]="src" target="_blank" rel="noopener" class="-mx-1.5 -mt-1 block">
                  <img
                    [src]="src"
                    [alt]="'help.picture' | transloco"
                    class="max-h-64 w-auto max-w-full rounded-[14px] object-contain"
                    (load)="grew.emit()"
                  />
                </a>
              } @else {
                <span class="flex items-center gap-1.5 text-tag opacity-80">
                  <app-icon name="image" [size]="14" />{{ 'help.pictureLoading' | transloco }}
                </span>
              }
            }
            <p class="m-0 text-body break-words whitespace-pre-line">
              <bdi>{{ row.m.body }}</bdi>
            </p>
          </div>
          @if (row.last) {
            <span class="flex items-center gap-1 px-3 text-tag text-muted">
              @if (row.m.pending) {
                <app-icon name="clock" [size]="12" />{{ 'help.chat.sending' | transloco }}
              } @else {
                <time class="num" [attr.datetime]="row.m.at">{{ time(row.m.at) }}</time>
              }
            </span>
          }
        </article>
      }
    }
  `,
})
export class HelpThread {
  readonly requestId = input.required<string>();
  readonly messages = input.required<ChatMessage[]>();
  /** The history lines (M4.3b). */
  readonly events = input<HelpEvent[]>([]);
  /** Whose messages sit on the reading side; `platform` in a complaint taken to Lernova. */
  readonly side = input.required<'student' | 'team' | 'platform'>();
  readonly pictureUrl = input.required<(id: string, messageId: string) => Promise<string>>();
  /** A picture finished loading: the conversation grew taller. */
  readonly grew = output<void>();

  private readonly language = inject(LanguageService);
  protected readonly urls = signal<Record<string, string>>({});

  protected readonly rows = computed<Row[]>(() => {
    const team = this.side() === 'team';
    const locale = this.language.intlLocale();
    // Events and messages by time; a message on its way stays last. A step and the message
    // written with it share a time: the step comes first (taken, then answered).
    const items: (ChatMessage | HelpEvent)[] = [...this.messages(), ...this.events()];
    const order = (x: ChatMessage | HelpEvent) =>
      'pending' in x && x.pending ? Number.MAX_SAFE_INTEGER : new Date(x.at).getTime();
    items.sort((a, b) => order(a) - order(b) || Number(isMessage(a)) - Number(isMessage(b)));
    return items.map((x, i): Row => {
      const before = items[i - 1];
      const after = items[i + 1];
      const day = dayKey(x.at);
      const dayLine = !before || dayKey(before.at) !== day ? this.dayLabel(x.at, locale) : null;
      if (!isMessage(x)) {
        return { type: 'event', id: `e-${x.id}`, e: x, day: dayLine, key: eventKey(x, team) };
      }
      const joinsBefore = !!before && isMessage(before) && !dayLine && sameRun(before, x);
      const joinsAfter =
        !!after && isMessage(after) && dayKey(after.at) === day && sameRun(x, after);
      return {
        type: 'message',
        id: x.id,
        m: x,
        mine: x.fromPlatform
          ? this.side() === 'platform'
          : this.side() !== 'platform' && x.fromTeam === team,
        day: dayLine,
        first: !joinsBefore,
        last: !joinsAfter,
      };
    });
  });

  constructor() {
    effect(() => {
      const id = this.requestId();
      const list = this.messages();
      untracked(() => {
        for (const m of list) {
          if (!m.hasPicture || m.pending || this.urls()[m.id]) continue;
          void this.pictureUrl()(id, m.id)
            .then((url) => this.urls.update((all) => ({ ...all, [m.id]: url })))
            .catch(() => undefined);
        }
      });
    });
  }

  /** The student does not need their own name; the team sees which member wrote. */
  protected showName(row: MessageRow): boolean {
    return !(row.mine && this.side() === 'student');
  }

  protected bubble(row: MessageRow): string {
    const tone = row.m.internal
      ? 'border border-dashed border-accent/50 bg-accent-soft text-fg'
      : row.mine
        ? 'bg-ink text-on-ink'
        : 'bg-row text-fg';
    if (!row.last) return tone;
    return `${tone} ${row.mine ? 'rounded-ee-md' : 'rounded-es-md'}`;
  }

  protected eventIcon(kind: HelpEventKind): IconName {
    return kind === 'CLOSED' ? 'lock' : kind === 'ESCALATED' ? 'arrow-back' : 'user';
  }

  /** A name kept whole inside a sentence of the other language. */
  protected iso(name: string | null): string {
    return name ? `\u2068${name}\u2069` : '';
  }

  protected time(iso: string): string {
    return this.language.formatDate(iso, { timeStyle: 'short' });
  }

  private dayLabel(iso: string, locale: string): Day {
    const key = dayKey(iso);
    if (key === dayKey(new Date().toISOString())) return { key: 'help.chat.today' };
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (key === dayKey(yesterday.toISOString())) return { key: 'help.chat.yesterday' };
    const at = new Date(iso);
    const sameYear = at.getFullYear() === new Date().getFullYear();
    return {
      text: new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        ...(sameYear ? {} : { year: 'numeric' }),
      }).format(at),
    };
  }
}

function isMessage(x: ChatMessage | HelpEvent): x is ChatMessage {
  return 'body' in x;
}

/** The student reads only that it went to the teacher; the timer has no name. */
function eventKey(e: HelpEvent, team: boolean): string {
  if (!team) return `help.events.student.${e.kind}`;
  if (e.kind === 'CLOSED' && !e.actor) return 'help.events.team.CLOSED_TIMER';
  return `help.events.team.${e.kind}`;
}

/** The reader's local day. */
function dayKey(iso: string): string {
  const at = new Date(iso);
  return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
}

function sameRun(a: ChatMessage, b: ChatMessage): boolean {
  return (
    a.fromTeam === b.fromTeam &&
    a.fromPlatform === b.fromPlatform &&
    a.author === b.author &&
    a.internal === b.internal &&
    Math.abs(new Date(b.at).getTime() - new Date(a.at).getTime()) <= RUN_MINUTES * 60_000
  );
}

/** A request's status as a small tag; the colour says whose turn it is. */
@Component({
  selector: 'app-help-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'inline-flex' },
  template: `<span
    class="rounded-full px-2.5 py-0.5 text-tag font-semibold whitespace-nowrap"
    [class]="tone()"
    >{{ words() + '.' + side() + '.' + status() | transloco }}</span
  >`,
})
export class HelpStatusTag {
  readonly status = input.required<HelpStatus>();
  readonly side = input.required<'student' | 'team'>();
  /** Where its words are; complaints (M6.4) have their own. */
  readonly words = input('help.status');

  /** The side that has to act sees it in the accent colour. */
  protected tone(): string {
    if (this.status() === 'CLOSED') return 'bg-row text-muted';
    const waitsForMe = (this.status() === 'NEW') === (this.side() === 'team');
    return waitsForMe ? 'bg-accent-soft text-accent-text' : 'bg-positive-soft text-positive';
  }
}
