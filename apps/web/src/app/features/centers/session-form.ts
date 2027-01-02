import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  cairoToday,
  type GroupDetail,
  type GroupSession,
  type Room,
  type ScheduleConflict,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { BranchesApi } from './branches.api';
import { GroupsApi } from './groups.api';

const DURATIONS = [30, 45, 60, 75, 90, 105, 120, 150, 180, 240];

const toTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** The minute of the day an instant falls on in Cairo. */
function cairoMinute(iso: string): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(iso))
    .split(':')
    .map(Number);
  return h * 60 + m;
}

/** The Cairo day after today, as YYYY-MM-DD. */
function tomorrow(): string {
  return cairoToday(new Date(Date.now() + 86_400_000));
}

/**
 * Sets a make-up in place of a cancelled session, or adds a session to a group (M5.7): a day,
 * a time, a length and a room. The teacher is the group's; a room or teacher taken then is named.
 */
@Component({
  selector: 'app-session-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  template: `
    <div class="flex flex-col gap-3 rounded-row bg-row p-3" data-session-form>
      <p class="m-0 text-caption font-medium">
        @if (makeupFor(); as s) {
          {{ 'sessionChanges.makeupFor' | transloco: { time: when(s.startsAt) } }}
        } @else {
          {{ 'sessionChanges.extraTitle' | transloco }}
        }
      </p>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_7rem_1fr]">
        <input
          class="lx-input num"
          type="date"
          [min]="today"
          [attr.aria-label]="'sessionChanges.date' | transloco"
          [value]="date()"
          (change)="date.set($any($event.target).value)"
          data-session-date
        />
        <input
          class="lx-input num"
          type="time"
          step="300"
          [attr.aria-label]="'groups.slots.start' | transloco"
          [value]="start()"
          (change)="start.set($any($event.target).value)"
          data-session-start
        />
        <select
          class="lx-input num"
          [attr.aria-label]="'groups.slots.duration' | transloco"
          (change)="duration.set(+$any($event.target).value)"
        >
          @for (d of durations; track d) {
            <option [value]="d" [selected]="d === duration()">
              {{ 'groups.slots.minutes' | transloco: { count: d } }}
            </option>
          }
        </select>
        @if (group().mode !== 'ONLINE') {
          <select
            class="lx-input"
            [attr.aria-label]="'groups.form.room' | transloco"
            (change)="roomId.set($any($event.target).value)"
            data-session-room
          >
            @for (r of rooms(); track r.id) {
              <option [value]="r.id" [selected]="r.id === roomId()">{{ r.name }}</option>
            }
          </select>
        } @else {
          <span class="flex items-center text-caption text-muted">{{
            'groups.mode.ONLINE' | transloco
          }}</span>
        }
      </div>
      @if (error(); as message) {
        <app-alert data-session-error>{{ message }}</app-alert>
      }
      <div class="flex flex-wrap gap-2">
        <button
          appButton
          type="button"
          variant="accent"
          size="sm"
          [loading]="busy()"
          (click)="save()"
          data-save-session
        >
          {{ 'sessionChanges.save' | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
      <p class="m-0 text-caption text-muted">{{ 'sessionChanges.formNote' | transloco }}</p>
    </div>
  `,
})
export class SessionForm implements OnInit {
  private readonly api = inject(GroupsApi);
  private readonly branches = inject(BranchesApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly group = input.required<GroupDetail>();
  /** The cancelled session this one makes up for; none for an added session. */
  readonly makeupFor = input<GroupSession | null>(null);
  readonly saved = output<GroupDetail>();
  readonly canceled = output();

  protected readonly durations = DURATIONS;
  protected readonly today = cairoToday();
  protected readonly date = signal(tomorrow());
  protected readonly start = signal('16:00');
  protected readonly duration = signal(90);
  protected readonly roomId = signal('');
  protected readonly rooms = signal<Room[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    const g = this.group();
    const from = this.makeupFor();
    if (from) {
      this.start.set(toTime(cairoMinute(from.startsAt)));
      this.duration.set(Math.round((Date.parse(from.endsAt) - Date.parse(from.startsAt)) / 60_000));
    } else if (g.slots[0]) {
      this.start.set(toTime(g.slots[0].startMinute));
      this.duration.set(g.slots[0].durationMinutes);
    }
    this.roomId.set(from?.room?.id ?? g.room?.id ?? '');
    if (g.mode !== 'ONLINE') {
      void this.branches
        .branch(g.branch.id)
        .then((b) => this.rooms.set(b.roomList.filter((r) => !r.archivedAt)))
        .catch(() => undefined);
    }
  }

  protected when(iso: string): string {
    return this.language.formatDate(iso, CAIRO_DATE_TIME);
  }

  protected async save(): Promise<void> {
    const [h, m] = (this.start() || '00:00').split(':').map(Number);
    const online = this.group().mode === 'ONLINE';
    this.busy.set(true);
    this.error.set(null);
    try {
      this.saved.emit(
        await this.api.addSession(this.group().id, {
          date: this.date(),
          startMinute: h * 60 + m,
          durationMinutes: this.duration(),
          roomId: online ? null : this.roomId() || null,
          makeupForId: this.makeupFor()?.id ?? null,
        }),
      );
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'SCHEDULE_CONFLICT' && error.details['kind']) {
        const clash = error.details as unknown as ScheduleConflict;
        this.error.set(
          this.transloco.translate(`groups.conflict.${clash.kind}`, {
            group: clash.groupName,
            time: this.when(clash.startsAt),
          }),
        );
      } else if (error.fieldErrors.length) {
        this.error.set(this.transloco.translate(`fields.${error.fieldErrors[0].code}`));
      } else {
        this.error.set(this.transloco.translate(error.messageKey));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
