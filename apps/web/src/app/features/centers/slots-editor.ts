import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  GROUP_LIMITS,
  type GroupDetail,
  type GroupSlotRequest,
  type Room,
  type ScheduleConflict,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { BranchesApi } from './branches.api';
import { GroupsApi } from './groups.api';
import { weekDays } from './schedule-format';

interface Row {
  weekday: number;
  /** "16:00", Cairo's clock. */
  start: string;
  duration: number;
  roomId: string;
}

const DURATIONS = [30, 45, 60, 75, 90, 105, 120, 150, 180, 240];

const toTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const toMinute = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

/**
 * Edits a group's weekly slots (M5.3, D98): day, start, length and room. Saving makes the
 * sessions to come again; a room or teacher already taken at that time is named in the answer.
 */
@Component({
  selector: 'app-slots-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon],
  template: `
    <div class="flex flex-col gap-3" data-slots-editor>
      @for (row of rows(); track $index; let i = $index) {
        <div
          class="grid grid-cols-2 gap-2 rounded-row bg-row p-3 sm:grid-cols-[1fr_7rem_7rem_1fr_auto]"
          [attr.data-slot-row]="i"
        >
          <select
            class="lx-input"
            [attr.aria-label]="'groups.slots.day' | transloco"
            [value]="row.weekday"
            (change)="patch(i, { weekday: +$any($event.target).value })"
          >
            @for (d of days(); track d.day) {
              <option [value]="d.day" [selected]="d.day === row.weekday">{{ d.name }}</option>
            }
          </select>
          <input
            class="lx-input num"
            type="time"
            step="300"
            [attr.aria-label]="'groups.slots.start' | transloco"
            [value]="row.start"
            (change)="patch(i, { start: $any($event.target).value })"
            data-slot-start
          />
          <select
            class="lx-input num"
            [attr.aria-label]="'groups.slots.duration' | transloco"
            (change)="patch(i, { duration: +$any($event.target).value })"
          >
            @for (d of durations; track d) {
              <option [value]="d" [selected]="d === row.duration">
                {{ 'groups.slots.minutes' | transloco: { count: d } }}
              </option>
            }
          </select>
          @if (group().mode !== 'ONLINE') {
            <select
              class="lx-input"
              [attr.aria-label]="'groups.form.room' | transloco"
              (change)="patch(i, { roomId: $any($event.target).value })"
            >
              @for (r of rooms(); track r.id) {
                <option [value]="r.id" [selected]="r.id === row.roomId">{{ r.name }}</option>
              }
            </select>
          } @else {
            <span class="flex items-center text-caption text-muted">{{
              'groups.mode.ONLINE' | transloco
            }}</span>
          }
          <button
            appButton
            type="button"
            variant="ghost"
            size="sm"
            [attr.aria-label]="'groups.slots.remove' | transloco"
            (click)="remove(i)"
          >
            <app-icon name="trash" [size]="15" />
          </button>
        </div>
      }

      @if (!rows().length) {
        <p class="m-0 text-caption text-muted">{{ 'groups.noSlots' | transloco }}</p>
      }

      @if (error(); as message) {
        <app-alert data-slots-error>{{ message }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button
          appButton
          type="button"
          variant="outline"
          size="sm"
          [disabled]="rows().length >= maxSlots"
          (click)="add()"
          data-add-slot
        >
          <app-icon name="plus" [size]="15" />{{ 'groups.slots.add' | transloco }}
        </button>
        <button
          appButton
          type="button"
          variant="accent"
          size="sm"
          [loading]="busy()"
          (click)="save()"
          data-save-slots
        >
          {{ 'groups.slots.save' | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
      <p class="m-0 text-caption text-muted">{{ 'groups.slots.note' | transloco }}</p>
    </div>
  `,
})
export class SlotsEditor implements OnInit {
  private readonly api = inject(GroupsApi);
  private readonly branches = inject(BranchesApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly group = input.required<GroupDetail>();
  readonly saved = output<GroupDetail>();
  readonly canceled = output();

  protected readonly durations = DURATIONS;
  protected readonly maxSlots = GROUP_LIMITS.slotsPerGroup;
  protected readonly rows = signal<Row[]>([]);
  protected readonly rooms = signal<Room[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly days = computed(() => weekDays(this.language));

  ngOnInit(): void {
    const g = this.group();
    this.rows.set(
      g.slots.map((s) => ({
        weekday: s.weekday,
        start: toTime(s.startMinute),
        duration: s.durationMinutes,
        roomId: s.room?.id ?? g.room?.id ?? '',
      })),
    );
    if (g.mode !== 'ONLINE') {
      void this.branches
        .branch(g.branch.id)
        .then((b) => this.rooms.set(b.roomList.filter((r) => !r.archivedAt)))
        .catch(() => undefined);
    }
  }

  protected patch(index: number, change: Partial<Row>): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  }

  protected add(): void {
    const last = this.rows().at(-1);
    this.rows.update((rows) => [
      ...rows,
      {
        weekday: last ? (last.weekday + 2) % 7 : 6,
        start: last?.start ?? '16:00',
        duration: last?.duration ?? 90,
        roomId: last?.roomId ?? this.group().room?.id ?? '',
      },
    ]);
  }

  protected remove(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }

  protected async save(): Promise<void> {
    const online = this.group().mode === 'ONLINE';
    const slots: GroupSlotRequest[] = this.rows().map((r) => ({
      weekday: r.weekday,
      startMinute: toMinute(r.start || '00:00'),
      durationMinutes: r.duration,
      roomId: online ? null : r.roomId || null,
    }));
    this.busy.set(true);
    this.error.set(null);
    try {
      this.saved.emit(await this.api.setSlots(this.group().id, slots));
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'SCHEDULE_CONFLICT' && error.details['kind']) {
        const clash = error.details as unknown as ScheduleConflict;
        this.error.set(
          this.transloco.translate(`groups.conflict.${clash.kind}`, {
            group: clash.groupName,
            time: this.language.formatDate(clash.startsAt, CAIRO_DATE_TIME),
          }),
        );
      } else if (error.fieldErrors.length) {
        const f = error.fieldErrors[0];
        const row = Number(/slots\.(\d+)/.exec(f.field)?.[1] ?? 0) + 1;
        this.error.set(
          this.transloco.translate('groups.slots.rowError', {
            row,
            message: this.transloco.translate<string>(`fields.${f.code}`),
          }),
        );
      } else {
        this.error.set(this.transloco.translate(error.messageKey));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
