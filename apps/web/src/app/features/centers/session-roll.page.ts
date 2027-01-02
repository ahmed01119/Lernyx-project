import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  type RollRow,
  type SessionRoll,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME, CAIRO_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AttendanceApi } from './attendance.api';
import { QrScanner } from './qr-scanner';

/** What the desk last typed: who came in, or why not. */
type CheckInNote =
  | { kind: 'in'; name: string; status: AttendanceStatus; already: boolean }
  | { kind: 'error'; key: string; name?: string };

/**
 * A session's attendance (M5.6a, D127): typing students' numbers at the door, marking by hand,
 * and what the worker added after the end. Marks can be made from an hour before the start until
 * a day after the end; later only by those who may edit attendance.
 */
@Component({
  selector: 'app-session-roll-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    QrScanner,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="../../.."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
          'roll.back' | transloco
        }}
      </a>

      @if (failed(); as f) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="f" (retry)="load()" />
        </section>
      } @else if (roll(); as r) {
        <header class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="m-0 text-title font-semibold">
                <bdi>{{ r.group.name }}</bdi>
              </h1>
              <span
                class="rounded-full px-2.5 py-1 text-tag font-medium"
                [class]="r.state === 'OPEN' ? 'bg-accent-soft text-accent-text' : 'bg-row'"
                data-roll-state
                >{{ 'roll.state.' + r.state | transloco }}</span
              >
            </div>
            <span class="num text-caption text-muted">
              {{ r.startsAt | lxDate: dateTime }}
              @if (r.room) {
                · <bdi>{{ r.room.name }}</bdi>
              }
              · <bdi>{{ r.teacherName }}</bdi>
            </span>
          </div>
          <dl class="m-0 flex flex-wrap gap-2" data-roll-counts>
            @for (k of countKeys; track k) {
              <div class="flex items-baseline gap-1.5 rounded-row bg-row px-3 py-1.5">
                <dt class="text-caption text-muted">{{ 'roll.status.' + k | transloco }}</dt>
                <dd class="num m-0 font-semibold" [attr.data-count]="k">{{ r.counts[k] }}</dd>
              </div>
            }
          </dl>
        </header>

        @if (r.state === 'SOON') {
          <app-alert tone="info">{{
            'roll.opensAt' | transloco: { time: (r.opensAt | lxDate: time) }
          }}</app-alert>
        } @else if (r.closedAt) {
          <app-alert tone="info" data-roll-closed>{{
            (r.counts.ABSENT || r.online ? 'roll.closed' : 'roll.closedEmpty') | transloco
          }}</app-alert>
        } @else if (r.online) {
          <app-alert tone="info">{{ 'roll.onlineNote' | transloco }}</app-alert>
        }
        @if (!r.canMark && r.state === 'OVER') {
          <app-alert tone="info" data-roll-locked>{{ 'roll.locked' | transloco }}</app-alert>
        }
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }

        @if (r.canMark && r.state === 'OPEN') {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-check-in>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="m-0 text-heading font-semibold">{{ 'roll.door' | transloco }}</h2>
              <button
                appButton
                type="button"
                size="sm"
                [variant]="camera() ? 'accent' : 'outline'"
                [attr.aria-pressed]="camera()"
                (click)="camera.set(!camera())"
                data-camera
              >
                <app-icon name="camera" [size]="15" />{{
                  (camera() ? 'scanner.stop' : 'scanner.start') | transloco
                }}
              </button>
            </div>
            @if (camera()) {
              <app-qr-scanner (scanned)="scan($event)" />
            }
            <form class="flex flex-wrap gap-2" (submit)="$event.preventDefault(); checkIn()">
              <input
                #codeInput
                class="lx-input num min-w-0 flex-1"
                dir="ltr"
                inputmode="numeric"
                autocomplete="off"
                maxlength="20"
                [attr.aria-label]="'roll.codeLabel' | transloco"
                [placeholder]="'roll.codePlaceholder' | transloco"
                [value]="code()"
                (input)="code.set($any($event.target).value)"
                data-check-in-code
              />
              <button
                appButton
                type="submit"
                variant="accent"
                [loading]="checking()"
                [disabled]="!code().trim()"
                data-check-in-send
              >
                <app-icon name="check" [size]="16" />{{ 'roll.checkIn' | transloco }}
              </button>
            </form>
            @if (note(); as n) {
              @if (n.kind === 'in') {
                <app-alert tone="success" data-check-in-note>{{
                  (n.already ? 'roll.already' : 'roll.came.' + n.status)
                    | transloco: { name: n.name }
                }}</app-alert>
              } @else {
                <app-alert data-check-in-note>{{
                  n.key | transloco: { name: n.name ?? '' }
                }}</app-alert>
              }
            }
          </section>
        }

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">
            {{ 'roll.students' | transloco }}
            <span class="num text-caption font-normal text-muted">({{ r.rows.length }})</span>
          </h2>
          @if (r.rows.length) {
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              @for (row of r.rows; track row.studentId) {
                <li
                  class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-row bg-row px-3.5 py-2.5"
                  data-roll-row
                  [attr.data-status]="row.status"
                >
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <span class="flex min-w-0 flex-wrap items-center gap-2">
                      <strong class="truncate font-medium"
                        ><bdi>{{ row.name }}</bdi></strong
                      >
                      <span class="num text-caption text-muted" dir="ltr">{{ row.number }}</span>
                      @if (row.noAccount) {
                        <span class="rounded-full bg-card px-2 py-0.5 text-tag text-muted">{{
                          'enrollment.noAccount' | transloco
                        }}</span>
                      }
                      @if (!row.holds) {
                        <span class="rounded-full bg-card px-2 py-0.5 text-tag text-muted">{{
                          'roll.left' | transloco
                        }}</span>
                      }
                    </span>
                    @if (row.method) {
                      <span class="num text-caption text-muted">
                        {{ 'roll.method.' + row.method | transloco }}
                        @if (row.checkedInAt) {
                          · {{ row.checkedInAt | lxDate: time }}
                        }
                        @if (row.markedBy) {
                          · <bdi>{{ row.markedBy }}</bdi>
                        }
                      </span>
                    }
                  </div>
                  <div
                    class="flex flex-wrap gap-1"
                    role="group"
                    [attr.aria-label]="'roll.markFor' | transloco: { name: row.name }"
                  >
                    @for (st of statuses; track st) {
                      <button
                        type="button"
                        class="rounded-full px-3 py-1 text-caption font-medium transition-colors disabled:cursor-default"
                        [class]="
                          row.status === st
                            ? st === 'ABSENT'
                              ? 'bg-ink text-on-ink'
                              : 'bg-accent text-on-accent'
                            : 'bg-card text-fg hover:bg-track'
                        "
                        [attr.aria-pressed]="row.status === st"
                        [disabled]="!r.canMark || busy() === row.studentId"
                        (click)="set(row, st)"
                        [attr.data-mark]="st"
                      >
                        {{ 'roll.status.' + st | transloco }}
                      </button>
                    }
                  </div>
                </li>
              }
            </ul>
          } @else {
            <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
              {{ 'roll.none' | transloco }}
            </p>
          }
        </section>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class SessionRollPage {
  private readonly api = inject(AttendanceApi);

  readonly sessionId = input.required<string>();

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly time = CAIRO_TIME;
  protected readonly statuses = ATTENDANCE_STATUSES;
  protected readonly countKeys = [...ATTENDANCE_STATUSES, 'unmarked'] as const;
  protected readonly roll = signal<SessionRoll | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly code = signal('');
  protected readonly checking = signal(false);
  protected readonly note = signal<CheckInNote | null>(null);
  protected readonly camera = signal(false);
  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  constructor() {
    queueMicrotask(() => void this.load());
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.roll.set(await this.api.roll(this.sessionId()));
    } catch (e) {
      const error = toApiError(e);
      this.failed.set(error.status === 404 ? 'errors.SESSION_NOT_FOUND' : 'state.errorBody');
    }
  }

  /** Marks by hand; the mark already chosen, pressed again, is taken away. */
  protected async set(row: RollRow, status: AttendanceStatus): Promise<void> {
    this.busy.set(row.studentId);
    this.error.set(null);
    try {
      if (row.status === status) {
        await this.api.clear(this.sessionId(), row.studentId);
        this.put({ ...row, status: null, method: null, checkedInAt: null, markedBy: null });
      } else {
        this.put(await this.api.mark(this.sessionId(), row.studentId, status));
      }
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  /** A card read by the camera is checked in at once. */
  protected scan(code: string): void {
    this.code.set(code);
    void this.checkIn();
  }

  protected async checkIn(): Promise<void> {
    const code = this.code().trim();
    if (!code || this.checking()) return;
    this.checking.set(true);
    try {
      const result = await this.api.checkIn(this.sessionId(), code);
      this.put(result.row);
      this.note.set({
        kind: 'in',
        name: result.row.name,
        status: result.row.status!,
        already: result.already,
      });
      this.code.set('');
    } catch (e) {
      const error = toApiError(e);
      const name = typeof error.details['name'] === 'string' ? error.details['name'] : undefined;
      this.note.set({
        kind: 'error',
        key: error.code === 'STUDENT_NOT_FOUND' ? 'roll.unknown' : error.messageKey,
        name,
      });
    } finally {
      this.checking.set(false);
      // A USB reader types the next card straight into the box.
      queueMicrotask(() => this.codeInput()?.nativeElement.focus());
    }
  }

  /** Puts a changed row in place and counts again. */
  private put(row: RollRow): void {
    this.roll.update((r) => {
      if (!r) return r;
      const rows = r.rows.map((x) => (x.studentId === row.studentId ? row : x));
      const counts = { ...r.counts };
      for (const k of this.countKeys) counts[k] = 0;
      for (const x of rows) counts[x.status ?? 'unmarked'] += 1;
      return { ...r, rows, counts };
    });
  }
}
