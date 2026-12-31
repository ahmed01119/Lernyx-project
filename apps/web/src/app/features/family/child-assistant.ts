import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { ASSISTANT_LIMITS, type ChildAssistant as ChildAssistantState } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FamilyApi } from './family.api';

/** What a parent agrees to; a change here in meaning raises `ASSISTANT_CONSENT_VERSION`. */
const POINTS = ['what', 'wrong', 'sent', 'notSent', 'read', 'danger', 'kept'] as const;

/**
 * A parent's leave for the student's assistant (M10.4a, D122), on the child's page: what it is,
 * what is sent and who reads it, then two things to confirm. Shows nothing until Lernova opens
 * the assistant.
 */
@Component({
  selector: 'app-child-assistant',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe, Alert, Button],
  host: { class: 'block empty:hidden' },
  template: `
    @if (state(); as s) {
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="m-0 text-heading font-semibold">
            {{ 'family.assistant.title' | transloco }}
          </h2>
          <span
            class="rounded-full px-2.5 py-0.5 text-tag font-semibold"
            [class]="s.on ? 'bg-positive-soft text-positive' : 'bg-row text-muted'"
            >{{ (s.on ? 'assistant.on' : 'assistant.off') | transloco }}</span
          >
        </div>
        <p class="m-0 text-caption">{{ 'family.assistant.body' | transloco }}</p>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        @if (s.on) {
          <p class="num m-0 text-caption text-muted">
            {{
              (s.mine ? 'family.assistant.byYou' : 'family.assistant.byOther')
                | transloco: { date: (s.since | lxDate) }
            }}
          </p>
          <p class="num m-0 text-caption">
            {{
              'family.assistant.used'
                | transloco: { n: (s.used | lxNumber), days: (days | lxNumber) }
            }}
          </p>
          <button
            appButton
            type="button"
            size="sm"
            variant="outline"
            class="self-start"
            [loading]="busy()"
            (click)="set(false)"
          >
            {{ 'family.assistant.turnOff' | transloco }}
          </button>
        } @else if (!s.gradeFits) {
          <p class="m-0 text-caption text-muted">{{ 'family.assistant.grade' | transloco }}</p>
        } @else if (reading()) {
          <ul
            class="m-0 flex list-disc flex-col gap-1.5 rounded-row bg-row py-3 ps-8 pe-4 text-caption"
          >
            @for (p of points; track p) {
              <li>{{ 'family.assistant.points.' + p | transloco }}</li>
            }
          </ul>
          <label class="flex cursor-pointer items-start gap-2.5 text-caption">
            <input
              #g
              type="checkbox"
              class="lx-checkbox mt-px"
              [checked]="guardian()"
              (change)="guardian.set(g.checked)"
            />
            <span>{{ 'family.assistant.guardian' | transloco }}</span>
          </label>
          <label class="flex cursor-pointer items-start gap-2.5 text-caption">
            <input
              #a
              type="checkbox"
              class="lx-checkbox mt-px"
              [checked]="age()"
              (change)="age.set(a.checked)"
            />
            <span>{{ 'family.assistant.age' | transloco }}</span>
          </label>
          <div class="flex flex-wrap items-center gap-2">
            <button
              appButton
              type="button"
              size="sm"
              variant="ink"
              [disabled]="!ready()"
              [loading]="busy()"
              (click)="set(true)"
            >
              {{ 'family.assistant.agree' | transloco }}
            </button>
            <button appButton type="button" size="sm" variant="ghost" (click)="close()">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        } @else {
          <button
            appButton
            type="button"
            size="sm"
            variant="ink"
            class="self-start"
            (click)="reading.set(true)"
          >
            {{ 'family.assistant.start' | transloco }}
          </button>
        }
      </section>
    }
  `,
})
export class ChildAssistant {
  private readonly api = inject(FamilyApi);

  readonly childId = input.required<string>();
  protected readonly points = POINTS;
  protected readonly days = ASSISTANT_LIMITS.usedDays;
  protected readonly state = signal<ChildAssistantState | null>(null);
  /** The words are open, before agreeing to them. */
  protected readonly reading = signal(false);
  protected readonly guardian = signal(false);
  protected readonly age = signal(false);
  protected readonly ready = computed(() => this.guardian() && this.age());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.childId();
      this.state.set(null);
      this.close();
      // An extra on the page: when it cannot be read, the rest is still there.
      void this.api.assistant(id).then(
        (s) => id === this.childId() && this.state.set(s.available ? s : null),
        () => undefined,
      );
    });
  }

  protected close(): void {
    this.reading.set(false);
    this.guardian.set(false);
    this.age.set(false);
    this.error.set(null);
  }

  protected async set(on: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.state.set(await this.api.setAssistant(this.childId(), on));
      this.close();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
