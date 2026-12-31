import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  Injector,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ASSISTANT_LIMITS,
  ASSISTANT_REPORTS,
  type AssistantQuestion,
  type AssistantReport,
  type LessonAssistant as LessonAssistantState,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { AssistantAnswer } from './assistant-answer';
import { LessonAssistantApi } from './assistant.api';

/** The counter shows once a question gets this close to the limit. */
const COUNT_FROM = ASSISTANT_LIMITS.question - 100;
/** After these, what is on the page no longer holds: it is read again. */
const CHANGED = new Set([
  'ASSISTANT_CLOSED',
  'ASSISTANT_EXAM',
  'ASSISTANT_DAY',
  'ASSISTANT_ENDED',
  'ASSISTANT_NOT_FOUND',
]);

/**
 * The student's assistant on a lesson (M10.4b, D122): a closed line that opens into a
 * conversation about this lesson, with what it is and who reads it on top. Takes no room where it
 * is not offered.
 */
@Component({
  selector: 'app-lesson-assistant',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxNumberPipe, Alert, Button, Icon, AssistantAnswer],
  host: { '[class.hidden]': '!shown()', '[class.block]': 'shown()' },
  template: `
    @if (shown(); as s) {
      @if (s.state === 'NEEDS_PARENT') {
        <p class="m-0 text-caption text-muted">
          {{ 'assistant.chat.needsParent' | transloco }}
          <a routerLink="/learn/account" class="font-medium text-accent-text">{{
            'assistant.chat.linkParent' | transloco
          }}</a>
        </p>
      } @else if (s.state === 'EXAM') {
        <p class="m-0 text-caption text-muted">{{ 'assistant.chat.inExam' | transloco }}</p>
      } @else if (!open()) {
        <button
          type="button"
          (click)="open.set(true)"
          class="flex items-center gap-1.5 rounded-full border-0 bg-transparent p-0 text-caption font-medium text-accent-text hover:underline"
        >
          <app-icon name="bolt" [size]="16" />{{
            (s.conversation ? 'assistant.chat.goOn' : 'assistant.chat.start') | transloco
          }}
        </button>
      } @else {
        <div class="flex flex-col gap-3 rounded-row bg-row p-4">
          <div class="flex items-start justify-between gap-3">
            <div class="flex flex-col gap-0.5">
              <h2 class="m-0 text-caption font-semibold">
                {{ 'assistant.chat.title' | transloco }}
              </h2>
              <p class="m-0 text-tag text-muted">{{ 'assistant.chat.notice' | transloco }}</p>
            </div>
            <button
              type="button"
              (click)="open.set(false)"
              [attr.aria-label]="'common.close' | transloco"
              class="flex size-8 flex-none items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-card hover:text-fg"
            >
              <app-icon name="close" [size]="16" />
            </button>
          </div>

          <ol class="m-0 flex list-none flex-col gap-3 p-0" aria-live="polite">
            @for (q of questions(); track q.id) {
              <li class="flex flex-col gap-2">
                <p
                  class="m-0 max-w-[85%] self-end rounded-row bg-ink px-3.5 py-2 text-caption break-words whitespace-pre-line text-on-ink"
                  dir="auto"
                >
                  {{ q.body }}
                </p>
                <div class="flex flex-col gap-2 rounded-row bg-card px-3.5 py-3">
                  <app-assistant-answer [question]="q" [ownerTold]="ownerTold()" />
                  @if (q.outcome !== 'CONCERN') {
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-tag text-muted">
                      @if (q.ticketId; as ticket) {
                        <a [routerLink]="['/learn/help', ticket]" class="font-medium text-fg">{{
                          'assistant.chat.passed' | transloco
                        }}</a>
                      } @else {
                        <button
                          type="button"
                          class="border-0 bg-transparent p-0 text-tag font-medium text-accent-text hover:underline"
                          [disabled]="!!acting()"
                          (click)="pass(q)"
                        >
                          {{ 'assistant.chat.pass' | transloco }}
                        </button>
                      }
                      @if (concern() && !ownerTold()) {
                        <!-- Nobody on the team would see a report. -->
                      } @else if (q.reported) {
                        <span>{{ 'assistant.chat.reported' | transloco }}</span>
                      } @else if (q.outcome === 'ANSWERED' && reporting() !== q.id) {
                        <button
                          type="button"
                          class="border-0 bg-transparent p-0 text-tag text-muted hover:text-fg hover:underline"
                          (click)="reporting.set(q.id)"
                        >
                          {{ 'assistant.chat.report' | transloco }}
                        </button>
                      } @else if (q.outcome === 'ANSWERED') {
                        <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                          {{ 'assistant.chat.reportWhy' | transloco }}
                          @for (r of reports; track r) {
                            <button
                              type="button"
                              class="border-0 bg-transparent p-0 text-tag font-medium text-fg hover:underline"
                              [disabled]="!!acting()"
                              (click)="report(q, r)"
                            >
                              {{ 'assistant.report.' + r | transloco }}
                            </button>
                          }
                        </span>
                      }
                    </div>
                  }
                </div>
              </li>
            }
            @if (sending(); as body) {
              <li class="flex flex-col gap-2">
                <p
                  class="m-0 max-w-[85%] self-end rounded-row bg-ink px-3.5 py-2 text-caption break-words whitespace-pre-line text-on-ink opacity-70"
                  dir="auto"
                >
                  {{ body }}
                </p>
                <p class="m-0 text-caption text-muted" role="status">
                  {{ 'assistant.chat.writing' | transloco }}
                </p>
              </li>
            }
          </ol>

          @if (error(); as e) {
            <app-alert>{{ e | transloco }}</app-alert>
          }
          @if (ended() && !sending()) {
            @if (!concern()) {
              <p class="m-0 text-caption text-muted">{{ 'assistant.chat.ended' | transloco }}</p>
            }
            <button
              appButton
              type="button"
              size="sm"
              variant="outline"
              class="self-start"
              (click)="startOver()"
            >
              {{ 'assistant.chat.new' | transloco }}
            </button>
          } @else if (!s.leftToday && !sending()) {
            <p class="m-0 text-caption text-muted">{{ 'assistant.chat.dayUsed' | transloco }}</p>
          } @else if (!sending()) {
            <form class="flex flex-col gap-2" novalidate (submit)="$event.preventDefault(); ask()">
              <textarea
                #box
                class="lx-input bg-card"
                rows="2"
                dir="auto"
                [maxLength]="limits.question"
                [value]="body()"
                [attr.aria-label]="'assistant.chat.ask' | transloco"
                [placeholder]="'assistant.chat.ask' | transloco"
                (input)="body.set(box.value)"
                (keydown.control.enter)="ask()"
              ></textarea>
              <div class="flex items-center justify-between gap-3">
                <span class="num text-tag text-muted">
                  @if (body().length >= countFrom) {
                    {{ body().length | lxNumber }} / {{ limits.question | lxNumber }}
                  } @else {
                    {{ 'assistant.chat.left' | transloco: { n: (s.leftToday | lxNumber) } }}
                  }
                </span>
                <button appButton type="submit" size="sm" variant="ink" [disabled]="!body().trim()">
                  {{ 'assistant.chat.send' | transloco }}
                </button>
              </div>
            </form>
          }
        </div>
      }
    }
  `,
})
export class LessonAssistant {
  private readonly api = inject(LessonAssistantApi);
  private readonly injector = inject(Injector);

  readonly slug = input.required<string>();
  readonly lessonId = input.required<string>();

  protected readonly limits = ASSISTANT_LIMITS;
  protected readonly countFrom = COUNT_FROM;
  protected readonly reports = ASSISTANT_REPORTS;
  private readonly state = signal<LessonAssistantState | null>(null);
  protected readonly shown = computed(() => {
    const s = this.state();
    return s && s.state !== 'HIDDEN' ? s : null;
  });
  protected readonly open = signal(false);
  /** The next question starts a new conversation. */
  private readonly fresh = signal(false);
  private readonly conversation = computed(() =>
    this.fresh() ? null : (this.state()?.conversation ?? null),
  );
  protected readonly questions = computed(() => this.conversation()?.questions ?? []);
  protected readonly concern = computed(() => this.conversation()?.concern ?? null);
  protected readonly ownerTold = computed(() => !!this.conversation()?.ownerTold);
  protected readonly ended = computed(
    () => !!this.concern() || this.questions().length >= ASSISTANT_LIMITS.perConversation,
  );
  protected readonly body = signal('');
  /** The question on its way. */
  protected readonly sending = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  /** The question a report is being chosen for, and the one being reported or passed. */
  protected readonly reporting = signal<string | null>(null);
  protected readonly acting = signal<string | null>(null);
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  constructor() {
    effect(() => {
      const [slug, lessonId] = [this.slug(), this.lessonId()];
      untracked(() => {
        this.state.set(null);
        this.open.set(false);
        this.fresh.set(false);
        this.body.set('');
        this.sending.set(null);
        this.error.set(null);
        void this.load(slug, lessonId);
      });
    });
  }

  private async load(slug: string, lessonId: string): Promise<void> {
    try {
      const state = await this.api.read(slug, lessonId);
      if (lessonId === this.lessonId()) this.state.set(state);
    } catch {
      // An extra on the page: without it, the student asks the team.
    }
  }

  protected startOver(): void {
    this.fresh.set(true);
    this.error.set(null);
    afterNextRender(() => this.box()?.nativeElement.focus(), { injector: this.injector });
  }

  protected async ask(): Promise<void> {
    const body = this.body().trim();
    if (!body || this.sending()) return;
    const [slug, lessonId] = [this.slug(), this.lessonId()];
    this.sending.set(body);
    this.error.set(null);
    try {
      const state = await this.api.ask(slug, lessonId, this.conversation()?.id ?? null, body);
      if (lessonId !== this.lessonId()) return;
      this.state.set(state);
      this.fresh.set(false);
      this.body.set('');
    } catch (e) {
      if (lessonId !== this.lessonId()) return;
      const error = toApiError(e);
      this.error.set(error.messageKey);
      // The question stays in the box.
      if (error.code && CHANGED.has(error.code)) await this.load(slug, lessonId);
    } finally {
      if (lessonId === this.lessonId()) this.sending.set(null);
    }
  }

  protected report(q: AssistantQuestion, reported: AssistantReport): Promise<void> {
    return this.act(q, async () => {
      await this.api.report(this.slug(), this.lessonId(), q.id, reported);
      this.reporting.set(null);
      return { reported };
    });
  }

  protected pass(q: AssistantQuestion): Promise<void> {
    return this.act(q, async () => ({
      ticketId: await this.api.pass(this.slug(), this.lessonId(), q.id),
    }));
  }

  private async act(
    q: AssistantQuestion,
    what: () => Promise<Partial<AssistantQuestion>>,
  ): Promise<void> {
    if (this.acting()) return;
    this.acting.set(q.id);
    this.error.set(null);
    try {
      const change = await what();
      this.state.update((s) =>
        s?.conversation
          ? {
              ...s,
              conversation: {
                ...s.conversation,
                questions: s.conversation.questions.map((x) =>
                  x.id === q.id ? { ...x, ...change } : x,
                ),
              },
            }
          : s,
      );
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.acting.set(null);
    }
  }
}
