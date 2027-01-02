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
import {
  type EnrolledStudent,
  type FormerStudent,
  normalizeEgyptianMobile,
  ratePercent,
  type StudentClash,
  type StudentLookup,
  type WaitlistEntry,
} from '@edu/shared';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE, CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { SkeletonRows } from '../../shared/ui/states';
import { AttendanceApi } from './attendance.api';
import { GroupsApi } from './groups.api';
import { PoundsPipe } from './schedule-format';
import { CardPrinter } from './student-card-sheet';
import { type MoveDone, StudentMovePanel } from './student-move-panel';

/**
 * A group's students (M5.5a, D103): who has a place, and for the desk a phone-first form. The
 * phone is looked up first, so the desk sees a known name and types one only for a new student.
 * When the group is full the same form adds to the waitlist (M5.5b), shown under the students.
 */
@Component({
  selector: 'app-group-students',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    PoundsPipe,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    FormField,
    Icon,
    SkeletonRows,
    StudentMovePanel,
  ],
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card" data-group-students>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-baseline gap-2">
          <h2 class="m-0 text-heading font-semibold">{{ 'enrollment.title' | transloco }}</h2>
          <span class="num text-caption text-muted" data-seats>{{
            'enrollment.seats' | transloco: { taken: students().length, capacity: capacity() }
          }}</span>
          @if (held()) {
            <span class="num text-caption text-accent" data-held>{{
              'enrollment.held' | transloco: { n: held() }
            }}</span>
          }
        </div>
        @if (canRegister() && (students().length || (!archived() && !adding()))) {
          <div class="flex flex-wrap gap-2">
            @if (students().length) {
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [loading]="cardBusy() === 'all'"
                [disabled]="!!cardBusy()"
                (click)="printAll()"
                data-print-cards
              >
                <app-icon name="printer" [size]="15" />{{ 'cards.printAll' | transloco }}
              </button>
            }
            @if (!archived() && !adding()) {
              <button
                appButton
                type="button"
                [variant]="full() ? 'outline' : 'accent'"
                size="sm"
                (click)="open()"
                [attr.data-add-student]="full() ? null : ''"
                [attr.data-add-waiting]="full() ? '' : null"
              >
                <app-icon [name]="full() ? 'clock' : 'plus'" [size]="15" />{{
                  (full() ? 'enrollment.wait' : 'enrollment.add') | transloco
                }}
              </button>
            }
          </div>
        }
        @if (cardError() && !panel()) {
          <app-alert class="basis-full">{{ cardError()! | transloco }}</app-alert>
        }
      </div>
      <div class="h-1.5 overflow-hidden rounded-full bg-row" aria-hidden="true">
        <span
          class="block h-full rounded-full"
          [class]="full() ? 'bg-accent' : 'bg-positive'"
          [style.width.%]="percent()"
        ></span>
      </div>
      @if (full() && canRegister() && !archived()) {
        <p class="m-0 text-caption text-muted" data-group-full>
          {{ 'enrollment.full' | transloco }}
        </p>
      }

      @if (adding()) {
        <form
          class="flex flex-col gap-3 rounded-row bg-row p-4"
          (submit)="$event.preventDefault(); save()"
          data-enroll-form
        >
          <app-field
            for="enroll-phone"
            [label]="'enrollment.phone' | transloco"
            [hint]="'enrollment.phoneHint' | transloco"
            [error]="fieldError('phone')"
          >
            <input
              id="enroll-phone"
              class="lx-input num"
              dir="ltr"
              inputmode="tel"
              autocomplete="off"
              placeholder="010…"
              [value]="phone()"
              (input)="typed($any($event.target).value)"
              data-enroll-phone
            />
          </app-field>
          @if (lookup(); as l) {
            @if (l.found) {
              <p class="m-0 flex flex-wrap items-center gap-2 text-caption" data-known-student>
                <app-icon name="user" [size]="15" class="text-muted" />
                <strong class="font-semibold"
                  ><bdi>{{ l.fullName }}</bdi></strong
                >
                <span class="text-muted">{{
                  (l.found === 'RECORD' ? 'enrollment.knownRecord' : 'enrollment.knownAccount')
                    | transloco
                }}</span>
              </p>
            } @else {
              <app-field
                for="enroll-name"
                [label]="'enrollment.name' | transloco"
                [hint]="'enrollment.nameHint' | transloco"
                [error]="fieldError('fullName')"
              >
                <input
                  id="enroll-name"
                  class="lx-input"
                  maxlength="80"
                  [value]="fullName()"
                  (input)="fullName.set($any($event.target).value)"
                  data-enroll-name
                />
              </app-field>
            }
          }
          @if (error(); as key) {
            <app-alert>{{ key | transloco }}</app-alert>
          }
          <div class="flex flex-wrap gap-2">
            <button
              appButton
              type="submit"
              variant="accent"
              [loading]="busy()"
              [disabled]="!lookup()"
              data-enroll-save
            >
              {{ (waiting() ? 'enrollment.waitSave' : 'enrollment.save') | transloco }}
            </button>
            <button appButton type="button" variant="outline" (click)="adding.set(false)">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </form>
      }

      @if (notice(); as n) {
        <app-alert tone="success" data-students-notice>{{
          n.key | transloco: { name: n.name, group: n.group }
        }}</app-alert>
      }
      @if (clashes().length) {
        <app-alert tone="info" data-clash-warning>{{
          'enrollment.clash' | transloco: { groups: clashNames() }
        }}</app-alert>
      }

      @if (loading()) {
        <app-skeleton-rows [rows]="3" />
      } @else if (loadError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      } @else if (students().length) {
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (s of students(); track s.enrollmentId) {
            <li class="flex flex-col gap-1.5 rounded-row bg-row px-3.5 py-2.5" data-student>
              <div class="flex flex-col gap-1">
                <span class="flex min-w-0 items-center gap-2">
                  <strong class="truncate font-medium"
                    ><bdi>{{ s.fullName }}</bdi></strong
                  >
                  @if (!s.hasAccount) {
                    <span
                      class="rounded-full bg-card px-2 py-0.5 text-tag text-muted"
                      data-no-account
                      >{{ 'enrollment.noAccount' | transloco }}</span
                    >
                  }
                </span>
                <span
                  class="flex flex-wrap items-center justify-between gap-x-3 text-caption text-muted"
                >
                  <span class="flex items-center gap-3">
                    <span
                      class="num font-medium text-fg"
                      dir="ltr"
                      [title]="'cards.number' | transloco"
                      data-student-number
                      >{{ s.number }}</span
                    >
                    @let p = pct(s.attendance);
                    @if (p !== null) {
                      <span
                        class="num"
                        [title]="'rate.of' | transloco: s.attendance!"
                        data-student-rate
                        >{{ 'rate.group' | transloco: { percent: p } }}</span
                      >
                    }
                    <bdi dir="ltr" class="num">{{ local(s.phone) }}</bdi>
                    <span class="num">{{ s.startedAt | lxDate: date }}</span>
                    @if (s.owedPiasters !== null) {
                      <a
                        class="num rounded-full px-2 py-0.5 text-tag font-medium no-underline"
                        [class]="
                          s.owedPiasters
                            ? 'bg-accent-soft text-accent-text'
                            : 'bg-positive-soft text-positive'
                        "
                        [routerLink]="['../../center-students', s.studentId]"
                        [title]="'pay.open' | transloco"
                        data-student-owed
                        >{{
                          s.owedPiasters
                            ? ('pay.owes' | transloco: { amount: (s.owedPiasters | lxPounds) })
                            : ('pay.paidUp' | transloco)
                        }}</a
                      >
                    }
                  </span>
                  @if (canRegister() && panel()?.id !== s.enrollmentId) {
                    <span class="-me-2 flex gap-0.5 text-fg">
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="openPanel(s, 'card')"
                        data-card
                      >
                        <app-icon name="ticket" [size]="14" />{{ 'cards.open' | transloco }}
                      </button>
                      @if (!archived()) {
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          (click)="openPanel(s, 'move')"
                          data-move
                        >
                          <app-icon name="arrow-back" [size]="14" />{{
                            'transfer.open' | transloco
                          }}
                        </button>
                      }
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="openPanel(s, 'end')"
                        data-end
                      >
                        <app-icon name="close" [size]="14" />{{ 'withdraw.open' | transloco }}
                      </button>
                    </span>
                  }
                </span>
              </div>
              @if (panel(); as open) {
                @if (open.id === s.enrollmentId && open.mode === 'card') {
                  <div
                    class="flex flex-col gap-3 rounded-row border border-line bg-card p-3.5"
                    data-card-panel
                  >
                    <p class="m-0 text-caption text-muted">
                      {{ 'cards.about' | transloco: { number: s.number } }}
                    </p>
                    @if (cardError(); as e) {
                      <app-alert>{{ e | transloco }}</app-alert>
                    }
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="cardBusy() === 'print'"
                        [disabled]="!!cardBusy()"
                        (click)="printCard(s, false)"
                        data-print-card
                      >
                        <app-icon name="printer" [size]="15" />{{ 'cards.print' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        [loading]="cardBusy() === 'renew'"
                        [disabled]="!!cardBusy()"
                        (click)="printCard(s, true)"
                        data-renew-card
                      >
                        {{ 'cards.renew' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="panel.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </div>
                    <p class="m-0 text-tag text-muted">{{ 'cards.renewHint' | transloco }}</p>
                  </div>
                } @else if (open.id === s.enrollmentId) {
                  <app-student-move-panel
                    [groupId]="groupId()"
                    [student]="s"
                    [mode]="open.mode === 'move' ? 'move' : 'end'"
                    (done)="moved(s, $event)"
                    (cancelled)="panel.set(null)"
                  />
                }
              }
            </li>
          }
        </ul>
      } @else {
        <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
          {{ 'enrollment.none' | transloco }}
        </p>
      }

      @if (former().length) {
        <details class="group border-t border-line pt-4" data-former>
          <summary class="flex cursor-pointer list-none items-center justify-between gap-2">
            <h3 class="m-0 text-body font-semibold">
              {{ 'withdraw.former' | transloco }}
              <span class="num text-caption font-normal text-muted">({{ former().length }})</span>
            </h3>
            <app-icon name="chevron-down" [size]="16" class="text-muted group-open:rotate-180" />
          </summary>
          <ul class="m-0 mt-3 flex list-none flex-col gap-2 p-0">
            @for (f of former(); track f.enrollmentId) {
              <li
                class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-2.5 text-caption"
                data-former-student
              >
                <span class="flex flex-wrap items-center justify-between gap-2">
                  <strong class="text-body font-medium"
                    ><bdi>{{ f.fullName }}</bdi></strong
                  >
                  <span class="num text-muted"
                    >{{ f.startedAt | lxDate: date }} – {{ f.endedAt | lxDate: date }}</span
                  >
                </span>
                <span class="text-muted" data-former-reason>
                  @if (f.movedTo; as to) {
                    {{ 'withdraw.movedTo' | transloco: { group: to.name } }}
                  } @else {
                    {{ 'withdraw.reasons.' + f.reason | transloco }}
                  }
                  @if (f.note) {
                    · <bdi>{{ f.note }}</bdi>
                  }
                </span>
              </li>
            }
          </ul>
        </details>
      }

      @if (waitlist().length) {
        <div class="flex flex-col gap-2 border-t border-line pt-4" data-waitlist>
          <div class="flex flex-col gap-0.5">
            <h3 class="m-0 text-body font-semibold">
              {{ 'enrollment.waitlist' | transloco }}
              <span class="num text-caption font-normal text-muted">({{ waitlist().length }})</span>
            </h3>
            <p class="m-0 text-caption text-muted">{{ 'enrollment.waitlistHint' | transloco }}</p>
          </div>
          @if (actionError(); as key) {
            <app-alert>{{ key | transloco }}</app-alert>
          }
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            @for (w of waitlist(); track w.id) {
              <li
                class="flex flex-col gap-2 rounded-row px-3.5 py-2.5"
                [class]="w.status === 'OFFERED' ? 'border border-accent bg-card' : 'bg-row'"
                data-waiting
                [attr.data-status]="w.status"
              >
                <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span class="flex min-w-0 items-center gap-2">
                    @if (w.position) {
                      <span
                        class="num rounded-full bg-card px-2 py-0.5 text-tag text-muted"
                        data-position
                        >{{ 'enrollment.position' | transloco: { n: w.position } }}</span
                      >
                    }
                    <strong class="truncate font-medium"
                      ><bdi>{{ w.fullName }}</bdi></strong
                    >
                    @if (!w.hasAccount) {
                      <span class="rounded-full bg-card px-2 py-0.5 text-tag text-muted">{{
                        'enrollment.noAccount' | transloco
                      }}</span>
                    }
                  </span>
                  <bdi dir="ltr" class="num text-caption text-muted">{{ local(w.phone) }}</bdi>
                </div>
                @if (w.status === 'OFFERED') {
                  <span class="num flex items-center gap-1.5 text-caption text-accent" data-offered>
                    <app-icon name="clock" [size]="14" />
                    {{
                      'enrollment.offered'
                        | transloco: { until: (w.offerExpiresAt | lxDate: dateTime) }
                    }}
                    @if (!w.hasAccount) {
                      <span class="text-muted">· {{ 'enrollment.offeredCall' | transloco }}</span>
                    }
                  </span>
                }
                @if (canRegister() && !archived()) {
                  <div class="flex flex-wrap gap-2">
                    @if (w.status === 'OFFERED') {
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="acting() === w.id + ':give'"
                        [disabled]="!!acting()"
                        (click)="give(w)"
                        data-give
                      >
                        {{ 'enrollment.give' | transloco }}
                      </button>
                    }
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [loading]="acting() === w.id + ':remove'"
                      [disabled]="!!acting()"
                      (click)="remove(w)"
                      data-unwait
                    >
                      <app-icon name="trash" [size]="14" />{{ 'enrollment.remove' | transloco }}
                    </button>
                  </div>
                }
              </li>
            }
          </ul>
        </div>
      }
    </section>
  `,
})
export class GroupStudentsSection {
  /** A rate as a whole percent, or null before any session counted (M5.6b). */
  protected readonly pct = ratePercent;

  private readonly api = inject(GroupsApi);
  private readonly attendance = inject(AttendanceApi);
  private readonly printer = inject(CardPrinter);

  readonly groupId = input.required<string>();
  readonly capacity = input.required<number>();
  readonly archived = input(false);
  readonly canRegister = input(false);
  /** How many have a place, after each change. */
  readonly changed = output<number>();

  protected readonly date = CAIRO_DATE;
  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly students = signal<EnrolledStudent[]>([]);
  /** Places held for students offered one from the waitlist. */
  protected readonly held = signal(0);
  protected readonly waitlist = signal<WaitlistEntry[]>([]);
  protected readonly former = signal<FormerStudent[]>([]);
  /** The student whose move or ending form is open. */
  protected readonly panel = signal<{ id: string; mode: 'move' | 'end' | 'card' } | null>(null);
  protected readonly cardBusy = signal<'print' | 'renew' | 'all' | null>(null);
  protected readonly cardError = signal<string | null>(null);
  /** The open form adds to the waitlist, because the group was full when it opened. */
  protected readonly waiting = signal(false);
  /** `<entry id>:give|remove` while it is being sent. */
  protected readonly acting = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly phone = signal('');
  protected readonly fullName = signal('');
  protected readonly lookup = signal<StudentLookup | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly fieldErrors = signal<{ field: string; code: string }[]>([]);
  protected readonly notice = signal<{ key: string; name: string; group?: string } | null>(null);
  protected readonly clashes = signal<StudentClash[]>([]);
  /** Lookups for a phone typed before are dropped. */
  private asked = 0;

  protected readonly full = computed(() => this.students().length + this.held() >= this.capacity());
  protected readonly percent = computed(() =>
    Math.min(100, Math.round((this.students().length / Math.max(1, this.capacity())) * 100)),
  );
  protected readonly clashNames = computed(() =>
    this.clashes()
      .map((c) => c.groupName)
      .join('، '),
  );

  constructor() {
    // A new capacity can offer places from the waitlist, so both lists load again with it.
    effect(() => {
      this.capacity();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      // The waitlist first: reading it offers free places, which the students then count as held.
      const waiting = await this.api.waitlist(this.groupId());
      const now = await this.api.students(this.groupId());
      this.show(now);
      this.waitlist.set(waiting.entries);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected open(): void {
    this.adding.set(true);
    this.waiting.set(this.full());
    this.phone.set('');
    this.fullName.set('');
    this.lookup.set(null);
    this.error.set(null);
    this.fieldErrors.set([]);
    this.notice.set(null);
    this.clashes.set([]);
  }

  private show(now: { students: EnrolledStudent[]; held: number; former: FormerStudent[] }): void {
    this.students.set(now.students);
    this.held.set(now.held);
    this.former.set(now.former);
  }

  protected openPanel(student: EnrolledStudent, mode: 'move' | 'end' | 'card'): void {
    this.panel.set({ id: student.enrollmentId, mode });
    this.cardError.set(null);
    this.adding.set(false);
    this.notice.set(null);
    this.clashes.set([]);
  }

  /** Prints the cards of every student in the group, by number. */
  protected async printAll(): Promise<void> {
    this.cardBusy.set('all');
    this.cardError.set(null);
    try {
      await this.printer.print(await this.attendance.groupCards(this.groupId()));
    } catch (e) {
      this.cardError.set(toApiError(e).messageKey);
    } finally {
      this.cardBusy.set(null);
    }
  }

  /** Prints the student's card; a new one first, for a lost card (the old QR stops working). */
  protected async printCard(student: EnrolledStudent, renew: boolean): Promise<void> {
    this.cardBusy.set(renew ? 'renew' : 'print');
    this.cardError.set(null);
    try {
      const sheet = renew
        ? await this.attendance.renewCard(student.studentId)
        : await this.attendance.studentCard(student.studentId);
      await this.printer.print(sheet);
      this.panel.set(null);
    } catch (e) {
      this.cardError.set(toApiError(e).messageKey);
    } finally {
      this.cardBusy.set(null);
    }
  }

  /** A move or an ending finished: the freed place may have gone to the waitlist. */
  protected async moved(student: EnrolledStudent, done: MoveDone): Promise<void> {
    this.panel.set(null);
    const name = student.fullName;
    if (done.kind === 'waiting') {
      this.notice.set({ key: 'transfer.waiting', name, group: done.to });
      return;
    }
    this.show(done.result);
    if (done.kind === 'moved') {
      this.clashes.set(done.result.clashes);
      this.notice.set({ key: 'transfer.moved', name, group: done.to });
    } else {
      this.notice.set({ key: 'withdraw.ended', name });
    }
    this.changed.emit(done.result.students.length);
    await this.refresh();
  }

  /** Both lists again; reading the waitlist first offers free places, then counted as held. */
  private async refresh(): Promise<void> {
    try {
      const waiting = await this.api.waitlist(this.groupId());
      const now = await this.api.students(this.groupId());
      this.show(now);
      this.waitlist.set(waiting.entries);
    } catch {
      // The lists stay as they were; the next visit shows the truth.
    }
  }

  /** Looks the phone up as soon as it is a whole Egyptian mobile. */
  protected async typed(value: string): Promise<void> {
    this.phone.set(value);
    this.lookup.set(null);
    this.fieldErrors.set([]);
    const phone = normalizeEgyptianMobile(value);
    if (!phone) return;
    const ask = ++this.asked;
    try {
      const found = await this.api.lookup(phone);
      if (ask === this.asked) this.lookup.set(found);
    } catch (e) {
      if (ask === this.asked) this.error.set(toApiError(e).messageKey);
    }
  }

  protected fieldError(field: string): string | undefined {
    return this.fieldErrors().find((f) => f.field === field)?.code;
  }

  protected async save(): Promise<void> {
    const known = this.lookup();
    if (!known) return;
    const name = known.fullName ?? this.fullName().trim();
    if (!known.found && !name) {
      this.fieldErrors.set([{ field: 'fullName', code: 'REQUIRED' }]);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.fieldErrors.set([]);
    const body = { phone: this.phone(), fullName: known.found ? undefined : name };
    try {
      if (this.waiting()) {
        this.waitlist.set((await this.api.wait(this.groupId(), body)).entries);
        this.notice.set({ key: 'enrollment.waited', name });
      } else {
        const result = await this.api.enroll(this.groupId(), body);
        this.show(result);
        this.clashes.set(result.clashes);
        this.notice.set({ key: 'enrollment.added', name });
        this.changed.emit(result.students.length);
      }
      this.adding.set(false);
    } catch (e) {
      const error = toApiError(e);
      if (error.fieldErrors.length) this.fieldErrors.set(error.fieldErrors);
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  /** The desk gives an offered place, e.g. after calling a student with no account. */
  protected async give(entry: WaitlistEntry): Promise<void> {
    await this.act(entry, 'give', async () => {
      const result = await this.api.give(entry.id);
      this.show(result);
      this.clashes.set(result.clashes);
      this.changed.emit(result.students.length);
      this.notice.set({ key: 'enrollment.given', name: entry.fullName });
    });
  }

  protected async remove(entry: WaitlistEntry): Promise<void> {
    await this.act(entry, 'remove', async () => {
      this.waitlist.set((await this.api.unwait(entry.id)).entries);
      this.notice.set({ key: 'enrollment.removed', name: entry.fullName });
    });
  }

  /** Runs a waitlist action, then reloads both lists: one change can pass a place on. */
  private async act(entry: WaitlistEntry, kind: string, run: () => Promise<void>): Promise<void> {
    this.acting.set(`${entry.id}:${kind}`);
    this.actionError.set(null);
    this.notice.set(null);
    this.clashes.set([]);
    try {
      await run();
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
    } finally {
      this.acting.set(null);
    }
    await this.refresh();
  }

  /** +2010… shown the way Egyptians write it: 010… */
  protected local(phone: string): string {
    return phone.replace(/^\+20/, '0');
  }
}
