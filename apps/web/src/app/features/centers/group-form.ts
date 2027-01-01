import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  type OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import {
  GROUP_LIMITS,
  GROUP_MODES,
  GROUP_PAYMENTS,
  type BranchSummary,
  type GroupDetail,
  type GroupMode,
  type GroupOptions,
  type GroupPayment,
  type Room,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { FormState, minLength, required } from '../auth/form-helpers';
import { BranchesApi } from './branches.api';
import { GroupsApi } from './groups.api';

const whole =
  (min: number, max: number): ValidatorFn =>
  (c) => {
    if (c.value === '' || c.value === null) return null;
    const n = Number(c.value);
    if (!Number.isFinite(n) || n < min) return { code: 'TOO_LOW' };
    return n > max ? { code: 'TOO_HIGH' } : null;
  };

/**
 * Adds a group or edits one (M5.3, D98): its teacher, subject and grade, branch and usual room,
 * capacity, how it meets and how it is paid. The name follows the teacher, subject and grade
 * until it is typed in.
 */
@Component({
  selector: 'app-group-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField],
  template: `
    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-4"
      [class.lx-shake]="state.shake()"
      novalidate
      data-group-form
    >
      <div class="grid gap-4 sm:grid-cols-2">
        <app-field
          for="group-teacher"
          [label]="'groups.form.teacher' | transloco"
          [hint]="options()?.teachers?.length ? '' : ('groups.form.noTeachers' | transloco)"
          [error]="state.field('teacherUserId')"
        >
          <select id="group-teacher" class="lx-input" formControlName="teacherUserId">
            <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
            @for (t of options()?.teachers ?? []; track t.userId) {
              <option [value]="t.userId">{{ t.fullName }}</option>
            }
          </select>
        </app-field>
        <app-field
          for="group-subject"
          [label]="'groups.form.subject' | transloco"
          [error]="state.field('subjectId')"
        >
          <select id="group-subject" class="lx-input" formControlName="subjectId">
            <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
            @for (s of subjects(); track s.id) {
              <option [value]="s.id">{{ s.name }}</option>
            }
          </select>
        </app-field>
        <app-field
          for="group-grade"
          [label]="'groups.form.grade' | transloco"
          [error]="state.field('gradeLevelId')"
        >
          <select id="group-grade" class="lx-input" formControlName="gradeLevelId">
            <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
            @for (g of grades(); track g.id) {
              <option [value]="g.id">{{ g.name }}</option>
            }
          </select>
        </app-field>
        <app-field
          for="group-name"
          [label]="'groups.form.name' | transloco"
          [hint]="'groups.form.nameHint' | transloco"
          [error]="state.field('name')"
        >
          <input id="group-name" class="lx-input" formControlName="name" maxlength="80" />
        </app-field>
        <app-field
          for="group-mode"
          [label]="'groups.form.mode' | transloco"
          [hint]="mode() === 'IN_PERSON' ? '' : ('groups.form.onlineHint' | transloco)"
          [error]="state.field('mode')"
        >
          <select id="group-mode" class="lx-input" formControlName="mode">
            @for (m of modes; track m) {
              <option [value]="m">{{ 'groups.mode.' + m | transloco }}</option>
            }
          </select>
        </app-field>
        <app-field
          for="group-capacity"
          [label]="'groups.form.capacity' | transloco"
          [hint]="seatHint()"
          [error]="state.field('capacity')"
        >
          <input
            id="group-capacity"
            class="lx-input num"
            type="number"
            inputmode="numeric"
            min="1"
            [max]="maxCapacity"
            formControlName="capacity"
          />
        </app-field>
        <app-field
          for="group-branch"
          [label]="'groups.form.branch' | transloco"
          [error]="state.field('branchId')"
        >
          <select id="group-branch" class="lx-input" formControlName="branchId">
            <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
            @for (b of branches(); track b.id) {
              <option [value]="b.id">{{ b.name }}</option>
            }
          </select>
        </app-field>
        @if (mode() !== 'ONLINE') {
          <app-field
            for="group-room"
            [label]="'groups.form.room' | transloco"
            [error]="state.field('roomId')"
          >
            <select id="group-room" class="lx-input" formControlName="roomId">
              <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
              @for (r of rooms(); track r.id) {
                <option [value]="r.id">
                  {{ r.name }} · {{ 'groups.form.seats' | transloco: { count: r.seats } }}
                </option>
              }
            </select>
          </app-field>
        }
        <app-field
          for="group-payment"
          [label]="'groups.form.payment' | transloco"
          [error]="state.field('paymentType')"
        >
          <select id="group-payment" class="lx-input" formControlName="paymentType">
            @for (p of payments; track p) {
              <option [value]="p">{{ 'groups.payment.' + p | transloco }}</option>
            }
          </select>
        </app-field>
        @if (payment() === 'FREE_WITH_COURSE') {
          <app-field
            for="group-course"
            [label]="'groups.form.course' | transloco"
            [hint]="'groups.form.courseHint' | transloco"
            [error]="state.field('courseId')"
          >
            <select id="group-course" class="lx-input" formControlName="courseId">
              <option value="" disabled>{{ 'groups.form.pick' | transloco }}</option>
              @for (c of options()?.courses ?? []; track c.id) {
                <option [value]="c.id">{{ c.title }}</option>
              }
            </select>
          </app-field>
        } @else {
          <app-field
            for="group-price"
            [label]="'groups.form.price.' + payment() | transloco"
            [hint]="'groups.form.priceHint' | transloco"
            [error]="state.field('price') ?? state.field('pricePiasters')"
          >
            <input
              id="group-price"
              class="lx-input num"
              type="number"
              inputmode="decimal"
              min="1"
              step="0.5"
              formControlName="price"
            />
          </app-field>
        }
      </div>

      <div class="flex items-start gap-2.5 text-caption">
        <input
          id="group-listed"
          type="checkbox"
          class="lx-checkbox mt-px"
          formControlName="listed"
          data-group-listed
        />
        <label for="group-listed" class="flex cursor-pointer flex-col gap-0.5">
          <span class="font-medium">{{ 'groups.form.listed' | transloco }}</span>
          <span class="text-muted">{{ 'groups.form.listedHint' | transloco }}</span>
        </label>
      </div>

      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" size="sm" [loading]="state.busy()">
          {{ (group() ? 'common.save' : 'groups.add') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class GroupForm implements OnInit {
  private readonly api = inject(GroupsApi);
  private readonly branchesApi = inject(BranchesApi);
  private readonly taxonomy = inject(Taxonomy);
  private readonly transloco = inject(TranslocoService);

  /** The group being edited; none when adding one. */
  readonly group = input<GroupDetail | null>(null);
  readonly saved = output<GroupDetail>();
  readonly canceled = output();

  protected readonly modes = GROUP_MODES;
  protected readonly payments = GROUP_PAYMENTS;
  protected readonly maxCapacity = GROUP_LIMITS.maxCapacity;

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    teacherUserId: ['', [required]],
    subjectId: ['', [required]],
    gradeLevelId: ['', [required]],
    name: ['', [required, minLength(2)]],
    mode: this.fb.control<GroupMode>('IN_PERSON'),
    capacity: ['30', [required, whole(1, GROUP_LIMITS.maxCapacity)]],
    branchId: ['', [required]],
    roomId: [''],
    paymentType: this.fb.control<GroupPayment>('MONTHLY'),
    price: ['', [whole(0.5, GROUP_LIMITS.maxPricePiasters / 100)]],
    courseId: [''],
    listed: [true],
  });
  protected readonly state = new FormState(this.form);

  protected readonly options = signal<GroupOptions | null>(null);
  protected readonly branches = signal<BranchSummary[]>([]);
  protected readonly rooms = signal<Room[]>([]);

  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  protected readonly mode = computed(() => this.value().mode ?? 'IN_PERSON');
  protected readonly payment = computed(() => this.value().paymentType ?? 'MONTHLY');
  private readonly teacher = computed(() =>
    this.options()?.teachers.find((t) => t.userId === this.value().teacherUserId),
  );

  /** The teacher's subjects and grades first; every one when their profile is empty. */
  protected readonly subjects = computed(() => {
    const all = this.taxonomy.subjectsFor(this.value().gradeLevelId || null);
    const mine = this.teacher()?.subjectIds ?? [];
    return mine.length ? all.filter((s) => mine.includes(s.id)) : all;
  });
  protected readonly grades = computed(() => {
    const all = this.taxonomy.grades();
    const mine = this.teacher()?.gradeLevelIds ?? [];
    return mine.length ? all.filter((g) => mine.includes(g.id)) : all;
  });

  protected readonly seatHint = computed(() => {
    const room = this.rooms().find((r) => r.id === this.value().roomId);
    const capacity = Number(this.value().capacity);
    return room && this.mode() !== 'ONLINE' && capacity > room.seats
      ? this.transloco.translate('groups.form.seatWarning', { room: room.name, seats: room.seats })
      : '';
  });

  constructor() {
    void this.taxonomy.load().catch(() => undefined);
    void this.api
      .options()
      .then((o) => this.options.set(o))
      .catch(() => undefined);
    void this.branchesApi
      .list(false)
      .then((l) => this.branches.set(l.branches))
      .catch(() => undefined);

    // The rooms of the chosen branch; a room of another branch is cleared.
    effect(() => {
      const branchId = this.value().branchId;
      untracked(() => void this.loadRooms(branchId ?? ''));
    });
    // The suggested name, until the name is typed in.
    effect(() => {
      const v = this.value();
      const teacher = this.teacher();
      untracked(() => {
        const name = this.form.controls.name;
        if (name.dirty || this.group()) return;
        const parts = [
          v.subjectId ? this.taxonomy.subjectName(v.subjectId) : '',
          v.gradeLevelId ? this.taxonomy.gradeName(v.gradeLevelId) : '',
        ].filter(Boolean);
        const suggestion = [parts.join(' '), teacher?.fullName ?? ''].filter(Boolean).join(' – ');
        if (suggestion && suggestion !== name.value)
          name.setValue(suggestion, { emitEvent: false });
      });
    });
  }

  ngOnInit(): void {
    const g = this.group();
    if (!g) return;
    this.form.setValue({
      teacherUserId: g.teacher.userId,
      subjectId: g.subjectId,
      gradeLevelId: g.gradeLevelId,
      name: g.name,
      mode: g.mode,
      capacity: String(g.capacity),
      branchId: g.branch.id,
      roomId: g.room?.id ?? '',
      paymentType: g.paymentType,
      price: g.pricePiasters ? String(g.pricePiasters / 100) : '',
      courseId: g.course?.id ?? '',
      listed: g.listed,
    });
  }

  private async loadRooms(branchId: string): Promise<void> {
    if (!branchId) {
      this.rooms.set([]);
      return;
    }
    try {
      const branch = await this.branchesApi.branch(branchId);
      const open = branch.roomList.filter((r) => !r.archivedAt);
      this.rooms.set(open);
      const room = this.form.controls.roomId;
      if (room.value && !open.some((r) => r.id === room.value)) room.setValue('');
      if (!room.value && open.length === 1) room.setValue(open[0].id);
    } catch {
      this.rooms.set([]);
    }
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    const body = {
      name: v.name.trim(),
      teacherUserId: v.teacherUserId,
      subjectId: v.subjectId,
      gradeLevelId: v.gradeLevelId,
      branchId: v.branchId,
      roomId: v.mode === 'ONLINE' ? null : v.roomId || null,
      capacity: Number(v.capacity),
      mode: v.mode,
      paymentType: v.paymentType,
      pricePiasters:
        v.paymentType === 'FREE_WITH_COURSE' || v.price === ''
          ? null
          : Math.round(Number(v.price) * 100),
      courseId: v.paymentType === 'FREE_WITH_COURSE' ? v.courseId || null : null,
      listed: v.listed,
    };
    const g = this.group();
    let result: GroupDetail | undefined;
    const ok = await this.state.submit(async () => {
      result = g ? await this.api.update(g.id, body) : await this.api.create(body);
    });
    if (ok && result) this.saved.emit(result);
  }
}
