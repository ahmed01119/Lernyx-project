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
  type EnrolledStudent,
  normalizeEgyptianMobile,
  type StudentClash,
  type StudentLookup,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { SkeletonRows } from '../../shared/ui/states';
import { GroupsApi } from './groups.api';

/**
 * A group's students (M5.5a, D103): who has a place, and for the desk a phone-first form. The
 * phone is looked up first, so the desk sees a known name and types one only for a new student.
 */
@Component({
  selector: 'app-group-students',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, Alert, Button, FormField, Icon, SkeletonRows],
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card" data-group-students>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-baseline gap-2">
          <h2 class="m-0 text-heading font-semibold">{{ 'enrollment.title' | transloco }}</h2>
          <span class="num text-caption text-muted" data-seats>{{
            'enrollment.seats' | transloco: { taken: students().length, capacity: capacity() }
          }}</span>
        </div>
        @if (canRegister() && !archived() && !adding()) {
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            [disabled]="full()"
            (click)="open()"
            data-add-student
          >
            <app-icon name="plus" [size]="15" />{{ 'enrollment.add' | transloco }}
          </button>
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
              {{ 'enrollment.save' | transloco }}
            </button>
            <button appButton type="button" variant="outline" (click)="adding.set(false)">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </form>
      }

      @if (added(); as name) {
        <app-alert tone="success">{{ 'enrollment.added' | transloco: { name } }}</app-alert>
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
            <li
              class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-row bg-row px-3.5 py-2.5"
              data-student
            >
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
              <span class="flex items-center gap-3 text-caption text-muted">
                <bdi dir="ltr" class="num">{{ local(s.phone) }}</bdi>
                <span class="num">{{ s.startedAt | lxDate: date }}</span>
              </span>
            </li>
          }
        </ul>
      } @else {
        <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
          {{ 'enrollment.none' | transloco }}
        </p>
      }
    </section>
  `,
})
export class GroupStudentsSection implements OnInit {
  private readonly api = inject(GroupsApi);

  readonly groupId = input.required<string>();
  readonly capacity = input.required<number>();
  readonly archived = input(false);
  readonly canRegister = input(false);
  /** How many have a place, after each change. */
  readonly changed = output<number>();

  protected readonly date = CAIRO_DATE;
  protected readonly students = signal<EnrolledStudent[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly phone = signal('');
  protected readonly fullName = signal('');
  protected readonly lookup = signal<StudentLookup | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly fieldErrors = signal<{ field: string; code: string }[]>([]);
  protected readonly added = signal<string | null>(null);
  protected readonly clashes = signal<StudentClash[]>([]);
  /** Lookups for a phone typed before are dropped. */
  private asked = 0;

  protected readonly full = computed(() => this.students().length >= this.capacity());
  protected readonly percent = computed(() =>
    Math.min(100, Math.round((this.students().length / Math.max(1, this.capacity())) * 100)),
  );
  protected readonly clashNames = computed(() =>
    this.clashes()
      .map((c) => c.groupName)
      .join('، '),
  );

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.students.set((await this.api.students(this.groupId())).students);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected open(): void {
    this.adding.set(true);
    this.phone.set('');
    this.fullName.set('');
    this.lookup.set(null);
    this.error.set(null);
    this.fieldErrors.set([]);
    this.added.set(null);
    this.clashes.set([]);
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
    try {
      const result = await this.api.enroll(this.groupId(), {
        phone: this.phone(),
        fullName: known.found ? undefined : name,
      });
      this.students.set(result.students);
      this.clashes.set(result.clashes);
      this.added.set(name);
      this.adding.set(false);
      this.changed.emit(result.students.length);
    } catch (e) {
      const error = toApiError(e);
      if (error.fieldErrors.length) this.fieldErrors.set(error.fieldErrors);
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  /** +2010… shown the way Egyptians write it: 010… */
  protected local(phone: string): string {
    return phone.replace(/^\+20/, '0');
  }
}
