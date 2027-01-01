import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ASSISTANT_LIMITS, type SafetyCase } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AssistantAnswer } from '../assistant/assistant-answer';
import { SafetyApi } from './safety.api';

/** One conversation closed for a student's safety (D123), /admin/safety/:id. */
@Component({
  selector: 'app-safety-case-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    AssistantAnswer,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'safety.back' | transloco
        }}
      </a>
      @if (missing()) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state icon="shield" [title]="'errors.ASSISTANT_NOT_FOUND' | transloco" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(id())" />
        </section>
      } @else if (current(); as c) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
          <header class="flex flex-col gap-0.5">
            <h1 class="m-0 text-heading font-semibold break-words">
              <bdi>{{ c.student.name }}</bdi>
            </h1>
            <span class="text-tag text-muted">
              <a [routerLink]="['/admin/workspaces', c.workspace.id]" class="text-fg"
                ><bdi>{{ c.workspace.name }}</bdi></a
              >
              · <bdi>{{ c.lessonTitle }}</bdi> · <bdi>{{ c.courseTitle }}</bdi> ·
              <time class="num" [attr.datetime]="c.lastAt">{{ c.lastAt | lxDate: when }}</time>
            </span>
          </header>
          <app-alert>
            <strong class="block">{{ 'assistant.concern.' + c.concern | transloco }}</strong>
            {{ 'safety.read' | transloco }}
          </app-alert>
          <ol class="m-0 flex list-none flex-col gap-4 p-0">
            @for (q of c.thread; track q.id) {
              <li class="flex flex-col gap-2">
                <p
                  class="m-0 max-w-[85%] self-end rounded-row bg-ink px-3.5 py-2 text-caption break-words whitespace-pre-line text-on-ink"
                  dir="auto"
                >
                  {{ q.body }}
                </p>
                <div class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-3">
                  <span class="text-tag font-semibold text-muted">{{
                    'assistant.talks.seen' | transloco
                  }}</span>
                  <app-assistant-answer [question]="q" [ownerTold]="!c.held" />
                </div>
              </li>
            }
          </ol>
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
          <h2 class="m-0 text-body font-semibold">{{ 'safety.owner.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">
            {{ (c.held ? 'safety.owner.held' : 'safety.owner.shown') | transloco }}
          </p>
          @if (c.held) {
            @if (confirming()) {
              <div class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2">
                <span class="min-w-48 flex-1 text-caption text-accent-text">{{
                  'safety.owner.confirm' | transloco
                }}</span>
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy() === 'show'"
                  [disabled]="!!busy()"
                  (click)="show()"
                >
                  {{ 'safety.owner.yes' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="confirming.set(false)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            } @else {
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                class="self-start"
                (click)="confirming.set(true)"
              >
                {{ 'safety.owner.show' | transloco }}
              </button>
            }
          }
        </section>

        <form
          class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6"
          novalidate
          (submit)="$event.preventDefault(); handle()"
        >
          <label for="safety-note" class="text-body font-semibold">{{
            'safety.note.title' | transloco
          }}</label>
          <p class="m-0 text-caption text-muted">
            @if (c.handledAt; as at) {
              {{ 'safety.note.by' | transloco }} <bdi>{{ c.handledBy }}</bdi> ·
              <time class="num" [attr.datetime]="at">{{ at | lxDate: when }}</time>
            } @else {
              {{ 'safety.note.hint' | transloco }}
            }
          </p>
          <textarea
            #box
            id="safety-note"
            class="lx-input"
            rows="4"
            dir="auto"
            [maxLength]="noteMax"
            [value]="note()"
            (input)="note.set(box.value)"
          ></textarea>
          @if (error(); as e) {
            <app-alert>{{ e | transloco }}</app-alert>
          }
          <button
            appButton
            type="submit"
            size="sm"
            variant="ink"
            class="self-start"
            [loading]="busy() === 'handle'"
            [disabled]="!!busy() || !note().trim() || note().trim() === c.note"
          >
            {{ (c.handledAt ? 'safety.note.change' : 'safety.note.save') | transloco }}
          </button>
        </form>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class SafetyCasePage {
  private readonly api = inject(SafetyApi);

  /** Route parameter. */
  readonly id = input.required<string>();
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly noteMax = ASSISTANT_LIMITS.note;
  protected readonly current = signal<SafetyCase | null>(null);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly confirming = signal(false);
  protected readonly note = signal('');
  protected readonly busy = signal<'show' | 'handle' | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected async load(id: string): Promise<void> {
    this.current.set(null);
    this.missing.set(false);
    this.loadError.set(null);
    this.confirming.set(false);
    this.error.set(null);
    try {
      const got = await this.api.open(id);
      if (id !== this.id()) return;
      this.current.set(got);
      this.note.set(got.note);
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    }
  }

  protected show(): Promise<void> {
    return this.act('show', (id) => this.api.show(id));
  }

  protected handle(): Promise<void> {
    const note = this.note().trim();
    return this.act('handle', (id) => this.api.handle(id, note));
  }

  private async act(what: 'show' | 'handle', call: (id: string) => Promise<SafetyCase>) {
    const id = this.id();
    if (this.busy()) return;
    this.busy.set(what);
    this.error.set(null);
    try {
      const got = await call(id);
      if (id !== this.id()) return;
      this.current.set(got);
      this.confirming.set(false);
      void this.api.refreshWaiting();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
