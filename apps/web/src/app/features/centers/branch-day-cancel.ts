import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { cairoToday, SESSION_CHANGE_LIMITS, type DaySessions } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_TIME } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { GroupsApi } from './groups.api';

/**
 * Cancels every session of a branch on one day (M5.7): a holiday or a power cut. The day's
 * sessions are listed first; each group's students, parents and teacher are told.
 */
@Component({
  selector: 'app-branch-day-cancel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, Alert, Button, Icon],
  template: `
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-day-cancel>
      <div class="flex flex-col gap-1">
        <h2 class="m-0 text-heading font-semibold">{{ 'sessionChanges.day.title' | transloco }}</h2>
        <p class="m-0 text-caption text-muted">{{ 'sessionChanges.day.body' | transloco }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <input
          class="lx-input num w-auto"
          type="date"
          [min]="today"
          [attr.aria-label]="'sessionChanges.date' | transloco"
          [value]="date()"
          (change)="pick($any($event.target).value)"
          data-day-date
        />
        <button
          appButton
          type="button"
          variant="outline"
          size="sm"
          [loading]="busy() === 'list'"
          (click)="list()"
          data-day-list
        >
          <app-icon name="search" [size]="15" />{{ 'sessionChanges.day.show' | transloco }}
        </button>
      </div>
      @if (error(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      @if (done() !== null) {
        <p
          class="m-0 rounded-row bg-row px-3.5 py-3 text-caption font-medium"
          role="status"
          data-day-done
        >
          {{ done()! | lxCount: 'sessionChanges.day.done' }}
        </p>
      }
      @if (day(); as d) {
        @if (d.sessions.length) {
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            @for (s of d.sessions; track s.id) {
              <li
                class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-2.5"
                data-day-session
              >
                <bdi class="min-w-0 flex-1 truncate font-medium">{{ s.group.name }}</bdi>
                <span class="num text-caption text-muted">
                  {{ s.startsAt | lxDate: time }}
                  @if (s.room) {
                    · <bdi>{{ s.room }}</bdi>
                  }
                </span>
              </li>
            }
          </ul>
          <input
            class="lx-input"
            type="text"
            [attr.maxlength]="reasonMax"
            [placeholder]="'sessionChanges.reason' | transloco"
            [attr.aria-label]="'sessionChanges.reason' | transloco"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
            data-day-reason
          />
          <div class="flex flex-wrap gap-2">
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [loading]="busy() === 'cancel'"
              (click)="cancel()"
              data-day-confirm
            >
              {{ d.sessions.length | lxCount: 'sessionChanges.day.confirm' }}
            </button>
            <button appButton type="button" variant="ghost" size="sm" (click)="day.set(null)">
              {{ 'sessionChanges.keep' | transloco }}
            </button>
          </div>
        } @else {
          <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted" data-day-empty>
            {{ 'sessionChanges.day.none' | transloco }}
          </p>
        }
      }
    </section>
  `,
})
export class BranchDayCancel {
  private readonly api = inject(GroupsApi);

  readonly branchId = input.required<string>();

  protected readonly time = CAIRO_TIME;
  protected readonly today = cairoToday();
  protected readonly reasonMax = SESSION_CHANGE_LIMITS.reasonMax;
  protected readonly date = signal(cairoToday());
  protected readonly reason = signal('');
  protected readonly day = signal<DaySessions | null>(null);
  protected readonly done = signal<number | null>(null);
  protected readonly busy = signal<'list' | 'cancel' | null>(null);
  protected readonly error = signal<string | null>(null);

  protected pick(date: string): void {
    this.date.set(date);
    this.day.set(null);
    this.done.set(null);
  }

  protected async list(): Promise<void> {
    await this.run('list', async () => {
      this.done.set(null);
      this.day.set(await this.api.day(this.branchId(), this.date()));
    });
  }

  protected async cancel(): Promise<void> {
    await this.run('cancel', async () => {
      const { cancelled } = await this.api.cancelDay(
        this.branchId(),
        this.date(),
        this.reason().trim(),
      );
      this.done.set(cancelled);
      this.day.set(null);
      this.reason.set('');
    });
  }

  private async run(what: 'list' | 'cancel', call: () => Promise<void>): Promise<void> {
    this.busy.set(what);
    this.error.set(null);
    try {
      await call();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
