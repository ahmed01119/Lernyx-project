import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ATTENDANCE_LIMITS,
  ratePercent,
  SESSION_CHANGE_LIMITS,
  type GroupDetail,
  type GroupSession,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { GroupForm } from './group-form';
import { GroupStudentsSection } from './group-students';
import { GroupsApi } from './groups.api';
import { PoundsPipe, SlotPipe } from './schedule-format';
import { SessionForm } from './session-form';
import { SlotsEditor } from './slots-editor';
import { CardPrinter, StudentCardSheet } from './student-card-sheet';

/**
 * One group (M5.3, D98): its details, weekly slots, the sessions to come and its students
 * (M5.5a). Holders of `centers.group.manage` edit and archive it, of `centers.schedule.manage` its
 * slots, of `centers.student.register` register students.
 */
@Component({
  selector: 'app-group-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    GroupForm,
    GroupStudentsSection,
    SlotsEditor,
    SessionForm,
    StudentCardSheet,
    SlotPipe,
    PoundsPipe,
  ],
  template: `
    @if (printer.sheet(); as sheet) {
      <app-student-card-sheet [sheet]="sheet" />
    }
    <div class="flex flex-col gap-5">
      <a routerLink=".." class="flex items-center gap-1.5 self-start text-caption text-muted">
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
          'groups.back' | transloco
        }}
      </a>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (group(); as g) {
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex flex-col gap-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="m-0 text-title font-semibold">
                <bdi>{{ g.name }}</bdi>
              </h1>
              <span class="rounded-full bg-row px-2.5 py-1 text-tag font-medium">{{
                'groups.mode.' + g.mode | transloco
              }}</span>
              @if (g.archivedAt) {
                <span class="rounded-full bg-track px-2.5 py-1 text-tag font-medium text-muted">{{
                  'groups.archivedTag' | transloco
                }}</span>
              } @else if (!g.listed) {
                <span
                  class="flex items-center gap-1 rounded-full bg-track px-2.5 py-1 text-tag font-medium text-muted"
                  data-unlisted
                  ><app-icon name="eye-off" [size]="12" />{{
                    'groups.unlistedTag' | transloco
                  }}</span
                >
              }
            </div>
            <span class="text-caption text-muted">
              {{ taxonomy.subjectName(g.subjectId) }} · {{ taxonomy.gradeName(g.gradeLevelId) }}
            </span>
          </div>
          @if (canManage() && !editing()) {
            <div class="flex flex-wrap gap-2">
              @if (!g.archivedAt) {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  data-edit-group
                  (click)="editing.set(true)"
                >
                  <app-icon name="pencil" [size]="15" />{{ 'groups.edit' | transloco }}
                </button>
              }
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [loading]="busy()"
                data-archive-group
                (click)="toggleArchive(g)"
              >
                <app-icon name="archive" [size]="15" />{{
                  (g.archivedAt ? 'groups.restore' : 'groups.archive') | transloco
                }}
              </button>
            </div>
          }
        </div>

        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }
        @if (g.seatWarnings.length && !g.archivedAt) {
          <p
            class="m-0 flex items-start gap-2 rounded-row bg-accent-soft px-3.5 py-2.5 text-caption text-accent-text"
            data-seat-warning
          >
            <app-icon name="alert" [size]="15" />
            {{
              'groups.seatWarning'
                | transloco
                  : {
                      capacity: g.capacity,
                      rooms: seatRooms(g),
                    }
            }}
          </p>
        }

        @if (editing()) {
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'groups.edit' | transloco }}</h2>
            <app-group-form [group]="g" (saved)="saved($event)" (canceled)="editing.set(false)" />
          </section>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div class="flex flex-col gap-5">
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">{{ 'groups.details' | transloco }}</h2>
              <dl class="m-0 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'groups.form.teacher' | transloco }}</dt>
                  <dd class="m-0 font-medium">
                    <bdi>{{ g.teacher.fullName }}</bdi>
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'groups.form.branch' | transloco }}</dt>
                  <dd class="m-0 text-end font-medium">
                    <bdi>{{ g.branch.name }}</bdi>
                    @if (g.room) {
                      · <bdi>{{ g.room.name }}</bdi>
                    }
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'groups.form.capacity' | transloco }}</dt>
                  <dd class="num m-0 font-medium" data-capacity>
                    {{
                      'enrollment.seats'
                        | transloco: { taken: g.enrolledCount, capacity: g.capacity }
                    }}
                  </dd>
                </div>
                @if (g.attendance; as a) {
                  <div
                    class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3"
                  >
                    <dt class="text-caption text-muted">{{ 'rate.label' | transloco }}</dt>
                    <dd class="num m-0 font-medium" data-group-rate>
                      {{ 'rate.short' | transloco: { percent: pct(a) } }} ·
                      <span class="text-caption text-muted">{{ 'rate.of' | transloco: a }}</span>
                    </dd>
                  </div>
                }
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'groups.form.payment' | transloco }}</dt>
                  <dd class="num m-0 text-end font-medium">
                    @if (g.paymentType === 'FREE_WITH_COURSE') {
                      {{ 'groups.freeWith' | transloco: { course: g.course?.title ?? '' } }}
                    } @else {
                      {{
                        'groups.priceOf.' + g.paymentType
                          | transloco: { amount: (g.pricePiasters | lxPounds) }
                      }}
                    }
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'groups.remaining' | transloco }}</dt>
                  <dd class="num m-0 font-medium" data-remaining>
                    {{ g.remainingSessions | lxNumber }}
                  </dd>
                </div>
              </dl>
            </section>
            <app-group-students
              [groupId]="g.id"
              [capacity]="g.capacity"
              [archived]="!!g.archivedAt"
              [canRegister]="canRegister()"
              (changed)="enrolled($event)"
            />
          </div>

          <div class="flex flex-col gap-5">
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'groups.slots.title' | transloco }}
                </h2>
                @if (canSchedule() && !g.archivedAt && !scheduling()) {
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    data-edit-slots
                    (click)="scheduling.set(true)"
                  >
                    <app-icon name="clock" [size]="15" />{{ 'groups.slots.edit' | transloco }}
                  </button>
                }
              </div>
              @if (scheduling()) {
                <app-slots-editor
                  [group]="g"
                  (saved)="saved($event)"
                  (canceled)="scheduling.set(false)"
                />
              } @else if (g.slots.length) {
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (s of g.slots; track s.id) {
                    <li
                      class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3"
                      data-slot
                    >
                      <span class="num font-medium">{{ s | lxSlot }}</span>
                      <span class="text-caption text-muted">
                        @if (s.room) {
                          <bdi>{{ s.room.name }}</bdi>
                        } @else {
                          {{ 'groups.mode.ONLINE' | transloco }}
                        }
                      </span>
                    </li>
                  }
                </ul>
              } @else {
                <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
                  {{ 'groups.noSlots' | transloco }}
                </p>
              }
            </section>

            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="m-0 text-heading font-semibold">{{ 'groups.upcoming' | transloco }}</h2>
                @if (canSchedule() && !g.archivedAt && !adding()) {
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    data-add-extra
                    (click)="openForm(null)"
                  >
                    <app-icon name="plus" [size]="15" />{{ 'sessionChanges.extra' | transloco }}
                  </button>
                }
              </div>
              @if (adding() && !makeupFor()) {
                <app-session-form [group]="g" (saved)="changed($event)" (canceled)="closeForm()" />
              }
              @if (g.upcoming.length) {
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (s of g.upcoming; track s.id) {
                    <li
                      class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-2.5"
                      [attr.data-session]="s.cancelled ? 'cancelled' : s.kind"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                        <span
                          class="num flex min-w-0 flex-1 flex-wrap items-center gap-2 font-medium"
                          [class.text-muted]="s.cancelled"
                        >
                          <span [class.line-through]="s.cancelled">{{
                            s.startsAt | lxDate: dateTime
                          }}</span>
                          @if (s.cancelled) {
                            <span
                              class="rounded-full bg-track px-2 py-0.5 text-tag font-medium text-muted"
                              >{{ 'sessionChanges.cancelledTag' | transloco }}</span
                            >
                          } @else if (s.kind !== 'REGULAR') {
                            <span
                              class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                              data-kind
                              >{{ 'sessionChanges.kind.' + s.kind | transloco }}</span
                            >
                          }
                        </span>
                        <span class="text-caption text-muted">
                          @if (s.room) {
                            <bdi>{{ s.room.name }}</bdi>
                          } @else if (!s.live) {
                            {{ 'groups.mode.ONLINE' | transloco }}
                          }
                        </span>
                        @if (!s.cancelled) {
                          @if (rollOpen(s.startsAt)) {
                            <a
                              appButton
                              size="sm"
                              variant="outline"
                              [routerLink]="['sessions', s.id, 'roll']"
                              data-open-roll
                            >
                              <app-icon name="check" [size]="15" />{{ 'roll.open' | transloco }}
                            </a>
                          }
                          @if (
                            s.live ||
                            (g.mode !== 'IN_PERSON' && !g.archivedAt && isNear(s.startsAt))
                          ) {
                            <a
                              appButton
                              size="sm"
                              [variant]="s.live ? 'accent' : 'outline'"
                              [routerLink]="['sessions', s.id]"
                              data-open-session
                            >
                              <app-icon name="live" [size]="15" />{{
                                (s.live ? 'live.state.LIVE' : 'groups.openSession') | transloco
                              }}
                            </a>
                          }
                          @if (
                            canSchedule() && !g.archivedAt && !begun(s) && cancelling() !== s.id
                          ) {
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              data-cancel-session
                              (click)="askCancel(s.id)"
                            >
                              <app-icon name="close" [size]="15" />{{
                                'sessionChanges.cancel' | transloco
                              }}
                            </button>
                          }
                        } @else if (canSchedule() && !g.archivedAt) {
                          @if (!s.makeup && makeupFor()?.id !== s.id) {
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="outline"
                              data-set-makeup
                              (click)="openForm(s)"
                            >
                              <app-icon name="calendar" [size]="15" />{{
                                'sessionChanges.setMakeup' | transloco
                              }}
                            </button>
                          }
                          @if (!s.makeup && !begun(s)) {
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              [loading]="busy()"
                              data-restore-session
                              (click)="restore(s.id)"
                            >
                              {{ 'sessionChanges.restore' | transloco }}
                            </button>
                          }
                        }
                      </div>
                      @if (s.makeupFor; as from) {
                        <span class="num text-caption text-muted">{{
                          'sessionChanges.insteadOf'
                            | transloco: { time: (from.startsAt | lxDate: dateTime) }
                        }}</span>
                      }
                      @if (s.cancelled; as c) {
                        <span class="text-caption text-muted" data-cancel-note>
                          @if (c.reason) {
                            <bdi>{{ c.reason }}</bdi> ·
                          }
                          {{ 'sessionChanges.by' | transloco: { name: c.by } }} ·
                          @if (s.makeup; as mk) {
                            <span class="num font-medium text-fg" data-makeup-at>{{
                              'sessionChanges.madeUp'
                                | transloco: { time: (mk.startsAt | lxDate: dateTime) }
                            }}</span>
                          } @else {
                            {{ 'sessionChanges.noMakeup' | transloco }}
                          }
                        </span>
                        @if (s.untold) {
                          <span
                            class="flex items-start gap-1.5 text-caption text-accent-text"
                            data-untold
                          >
                            <app-icon name="phone" [size]="13" />{{
                              s.untold | lxCount: 'sessionChanges.untold'
                            }}
                          </span>
                        }
                      }
                      @if (cancelling() === s.id) {
                        <div class="flex flex-col gap-2" data-cancel-form>
                          <input
                            class="lx-input"
                            type="text"
                            [attr.maxlength]="reasonMax"
                            [placeholder]="'sessionChanges.reason' | transloco"
                            [attr.aria-label]="'sessionChanges.reason' | transloco"
                            [value]="reason()"
                            (input)="reason.set($any($event.target).value)"
                            data-cancel-reason
                          />
                          <p class="m-0 text-caption text-muted">
                            {{ 'sessionChanges.cancelNote' | transloco }}
                          </p>
                          <div class="flex flex-wrap gap-2">
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="accent"
                              [loading]="busy()"
                              data-confirm-cancel
                              (click)="cancel(s.id)"
                            >
                              {{ 'sessionChanges.confirmCancel' | transloco }}
                            </button>
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              (click)="cancelling.set(null)"
                            >
                              {{ 'sessionChanges.keep' | transloco }}
                            </button>
                          </div>
                        </div>
                      }
                      @if (makeupFor()?.id === s.id) {
                        <app-session-form
                          [group]="g"
                          [makeupFor]="s"
                          (saved)="changed($event)"
                          (canceled)="closeForm()"
                        />
                      }
                    </li>
                  }
                </ul>
              } @else {
                <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
                  {{ 'groups.noNext' | transloco }}
                </p>
              }
            </section>

            @if (g.recent.length) {
              <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-recent>
                <h2 class="m-0 text-heading font-semibold">{{ 'roll.recent' | transloco }}</h2>
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (s of g.recent; track s.id) {
                    <li
                      class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-2.5"
                      data-past
                    >
                      <a
                        [routerLink]="['sessions', s.id, 'roll']"
                        class="flex min-w-0 flex-1 flex-col gap-0.5 text-fg no-underline"
                        data-past-roll
                      >
                        <span class="num font-medium">{{ s.startsAt | lxDate: dateTime }}</span>
                        <span class="num text-caption text-muted">
                          @if (s.taken) {
                            {{ 'roll.summary' | transloco: { came: s.came, absent: s.absent } }}
                          } @else {
                            {{ 'roll.notTaken' | transloco }}
                          }
                        </span>
                      </a>
                      @if (s.online) {
                        <a
                          appButton
                          size="sm"
                          variant="ghost"
                          [routerLink]="['sessions', s.id]"
                          data-past-session
                        >
                          <app-icon name="live" [size]="14" />{{ 'roll.onlineRoom' | transloco }}
                        </a>
                      }
                    </li>
                  }
                </ul>
              </section>
            }
          </div>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class GroupPage {
  /** A rate as a whole percent, or null before any session counted (M5.6b). */
  protected readonly pct = ratePercent;

  private readonly api = inject(GroupsApi);
  private readonly workspace = inject(WorkspaceContext);
  protected readonly printer = inject(CardPrinter);
  protected readonly taxonomy = inject(Taxonomy);

  readonly groupId = input.required<string>();

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly group = signal<GroupDetail | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal(false);
  protected readonly scheduling = signal(false);
  protected readonly busy = signal(false);
  protected readonly reasonMax = SESSION_CHANGE_LIMITS.reasonMax;
  /** The session whose cancel reason is being typed (M5.7). */
  protected readonly cancelling = signal<string | null>(null);
  protected readonly reason = signal('');
  /** The session form is open: for a make-up of `makeupFor`, else for an added session. */
  protected readonly adding = signal(false);
  protected readonly makeupFor = signal<GroupSession | null>(null);

  protected readonly canManage = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.group.manage');
  });
  protected readonly canRegister = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.student.register');
  });
  protected readonly canSchedule = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.schedule.manage');
  });

  constructor() {
    void this.taxonomy.load().catch(() => undefined);
    queueMicrotask(() => void this.load());
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.group.set(await this.api.group(this.groupId()));
    } catch (e) {
      const error = toApiError(e);
      this.failed.set(error.status === 404 ? 'groups.notFound' : 'state.errorBody');
    }
  }

  protected enrolled(count: number): void {
    this.group.update((g) => (g ? { ...g, enrolledCount: count } : g));
  }

  /** Attendance opens an hour before a session (M5.6a). */
  protected rollOpen(startsAt: string): boolean {
    return Date.parse(startsAt) - Date.now() <= ATTENDANCE_LIMITS.opensBeforeMinutes * 60_000;
  }

  /** Within a day: a session months away has nothing to open yet. */
  protected isNear(startsAt: string): boolean {
    return Date.parse(startsAt) - Date.now() < 86_400_000;
  }

  protected seatRooms(g: GroupDetail): string {
    return g.seatWarnings.map((r) => `${r.name} (${r.seats})`).join('، ');
  }

  protected saved(group: GroupDetail): void {
    this.group.set(group);
    this.editing.set(false);
    this.scheduling.set(false);
    this.error.set(null);
  }

  protected async toggleArchive(g: GroupDetail): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.group.set(await this.api.setArchived(g.id, !g.archivedAt));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  /** A session begun may be neither cancelled nor restored. */
  protected begun(s: GroupSession): boolean {
    return Date.parse(s.startsAt) <= Date.now();
  }

  protected askCancel(id: string): void {
    this.closeForm();
    this.reason.set('');
    this.cancelling.set(id);
  }

  protected openForm(session: GroupSession | null): void {
    this.cancelling.set(null);
    this.makeupFor.set(session);
    this.adding.set(true);
  }

  protected closeForm(): void {
    this.adding.set(false);
    this.makeupFor.set(null);
  }

  protected changed(group: GroupDetail): void {
    this.closeForm();
    this.cancelling.set(null);
    this.saved(group);
  }

  protected cancel(id: string): Promise<void> {
    return this.run(() => this.api.cancelSession(id, this.reason().trim()));
  }

  protected restore(id: string): Promise<void> {
    return this.run(() => this.api.restoreSession(id));
  }

  private async run(call: () => Promise<GroupDetail>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed(await call());
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
