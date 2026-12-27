import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  type AccessGrant,
  type AccessTargetOption,
  cairoToday,
  type StudentAccess,
} from '@edu/shared';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { StudentLimitNotice } from '../commerce/student-limit-notice';
import { GrantForm } from './grant-form';
import { StudentMarks } from './student-marks';
import { StudentsApi } from './students.api';

/** A day on Egypt's calendar shown as that day wherever the page runs. */
const DAY = { dateStyle: 'medium', timeZone: 'UTC' } as const;

/**
 * Students and what they hold (M2.1b): the team gives a course or book by hand, moves its last
 * day, or takes it back. Seeing needs `students.view`; changes `students.access.manage`.
 */
@Component({
  selector: 'app-students-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    GrantForm,
    StudentMarks,
    StudentLimitNotice,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'students.title' | transloco }}</h1>
          @if (students().length) {
            <span class="num text-caption text-muted">{{
              activeCount() | lxCount: 'students.activeCount'
            }}</span>
          }
        </div>
        @if (canManage && !adding()) {
          <button appButton type="button" variant="accent" (click)="startAdding()">
            <app-icon name="plus" [size]="18" />{{ 'students.add' | transloco }}
          </button>
        }
      </div>

      <app-student-limit-notice from="access" />

      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-col gap-0.5">
            <h2 class="m-0 text-heading font-semibold">{{ 'students.add' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">{{ 'students.addHint' | transloco }}</p>
          </div>
          @if (targetsError(); as e) {
            <app-alert>{{ e | transloco }}</app-alert>
          } @else if (!targets()) {
            <app-skeleton-rows [rows]="3" />
          } @else if (!targets()!.length) {
            <p class="m-0 text-caption text-muted">{{ 'students.noTargets' | transloco }}</p>
          } @else {
            <app-grant-form
              [targets]="targets()!"
              (granted)="afterGrant()"
              (cancelled)="adding.set(false)"
            />
          }
        </section>
      }

      @if (actionError(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (!students().length) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="users"
            [title]="'students.emptyTitle' | transloco"
            [body]="'students.emptyBody' | transloco"
          />
        </section>
      } @else {
        <label class="relative block max-w-md">
          <span class="sr-only">{{ 'students.search' | transloco }}</span>
          <app-icon
            name="search"
            [size]="16"
            class="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            class="lx-input ps-10"
            type="search"
            [placeholder]="'students.search' | transloco"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />
        </label>

        @if (!shown().length) {
          <p class="m-0 text-caption text-muted">{{ 'students.noMatch' | transloco }}</p>
        }
        <ul class="m-0 flex list-none flex-col gap-3 p-0">
          @for (entry of shown(); track entry.student.id) {
            <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <a
                  [routerLink]="entry.student.id"
                  class="text-body font-semibold text-fg underline-offset-2 hover:underline"
                  ><bdi>{{ entry.student.fullName }}</bdi></a
                >
                <span class="num text-caption text-muted" dir="ltr">{{
                  entry.student.phone ?? entry.student.email
                }}</span>
              </div>
              <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                @for (g of entry.grants; track g.id) {
                  <li class="flex flex-col gap-2 rounded-row bg-row px-3 py-2.5">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span
                        class="rounded-full bg-card px-2 py-0.5 text-tag font-medium text-muted"
                        >{{ 'students.kind.' + g.target.kind | transloco }}</span
                      >
                      <span class="min-w-0 flex-1 text-body"
                        ><bdi>{{ g.target.title }}</bdi></span
                      >
                      @if (!g.current) {
                        <span
                          class="num rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
                          >{{
                            'students.endedOn' | transloco: { date: (g.endsOn | lxDate: day) }
                          }}</span
                        >
                      } @else if (g.endsOn) {
                        <span class="num text-caption text-muted">{{
                          'students.until' | transloco: { date: (g.endsOn | lxDate: day) }
                        }}</span>
                      } @else {
                        <span class="text-caption text-muted">{{
                          'students.forever' | transloco
                        }}</span>
                      }
                      @if (canManage && editing() !== g.id && revoking() !== g.id) {
                        <span class="flex gap-1">
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="startEditing(g)"
                          >
                            {{ 'students.changeEnd' | transloco }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="revoking.set(g.id)"
                          >
                            {{ 'students.revoke' | transloco }}
                          </button>
                        </span>
                      }
                    </div>
                    @if (g.note) {
                      <span class="text-caption text-muted"
                        ><bdi>{{ g.note }}</bdi></span
                      >
                    }
                    @if (editing() === g.id) {
                      <div class="flex flex-wrap items-center gap-2">
                        <input
                          class="lx-input num max-w-48"
                          type="date"
                          [min]="today"
                          [attr.aria-label]="'students.grant.until' | transloco"
                          [value]="newEnd()"
                          [disabled]="forever()"
                          (input)="newEnd.set($any($event.target).value)"
                        />
                        <label class="flex items-center gap-2 text-caption">
                          <input
                            type="checkbox"
                            class="lx-checkbox"
                            [checked]="forever()"
                            (change)="forever.set($any($event.target).checked)"
                          />{{ 'students.grant.forever' | transloco }}
                        </label>
                        <button
                          appButton
                          type="button"
                          variant="accent"
                          size="sm"
                          [loading]="busy()"
                          [disabled]="!forever() && (!newEnd() || newEnd() < today)"
                          (click)="saveEnd(g)"
                        >
                          {{ 'common.save' | transloco }}
                        </button>
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          (click)="editing.set(null)"
                        >
                          {{ 'common.cancel' | transloco }}
                        </button>
                      </div>
                    }
                    @if (revoking() === g.id) {
                      <div
                        class="flex flex-wrap items-center gap-2 rounded-full bg-accent-soft py-1 ps-3 pe-1"
                      >
                        <span class="flex-1 text-caption text-accent-text">{{
                          'students.revokeConfirm' | transloco
                        }}</span>
                        <button
                          appButton
                          type="button"
                          variant="accent"
                          size="sm"
                          [loading]="busy()"
                          (click)="revoke(g)"
                        >
                          {{ 'students.revoke' | transloco }}
                        </button>
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          (click)="revoking.set(null)"
                        >
                          {{ 'common.cancel' | transloco }}
                        </button>
                      </div>
                    }
                  </li>
                }
              </ul>
              @if (canSeeMarks) {
                <app-student-marks [userId]="entry.student.id" />
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class StudentsPage {
  private readonly api = inject(StudentsApi);
  protected readonly canManage = inject(WorkspaceContext).can('students.access.manage');
  protected readonly canSeeMarks = inject(WorkspaceContext).can('assessment.result.view');

  protected readonly students = signal<StudentAccess[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly adding = signal(false);
  protected readonly targets = signal<AccessTargetOption[] | null>(null);
  protected readonly targetsError = signal<string | null>(null);
  protected readonly editing = signal<string | null>(null);
  protected readonly revoking = signal<string | null>(null);
  protected readonly newEnd = signal('');
  protected readonly forever = signal(false);
  protected readonly busy = signal(false);
  protected readonly today = cairoToday();
  protected readonly day = DAY;

  protected readonly activeCount = computed(
    () => this.students().filter((s) => s.grants.some((g) => g.current)).length,
  );
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.students();
    return this.students().filter(
      (s) =>
        s.student.fullName.toLowerCase().includes(q) ||
        (s.student.phone ?? '').includes(q) ||
        (s.student.email ?? '').includes(q) ||
        s.grants.some((g) => g.target.title.toLowerCase().includes(q)),
    );
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.students.set(await this.api.list());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async startAdding(): Promise<void> {
    this.adding.set(true);
    if (this.targets()) return;
    this.targetsError.set(null);
    try {
      this.targets.set(await this.api.targets());
    } catch (e) {
      this.targetsError.set(toApiError(e).messageKey);
    }
  }

  protected async afterGrant(): Promise<void> {
    this.adding.set(false);
    await this.load();
  }

  protected startEditing(g: AccessGrant): void {
    this.revoking.set(null);
    this.forever.set(g.endsOn === null);
    this.newEnd.set(g.endsOn && g.endsOn >= this.today ? g.endsOn : '');
    this.editing.set(g.id);
  }

  protected async saveEnd(g: AccessGrant): Promise<void> {
    await this.act(async () => {
      await this.api.update(g.id, g.version, this.forever() ? null : this.newEnd());
      this.editing.set(null);
    });
  }

  protected async revoke(g: AccessGrant): Promise<void> {
    await this.act(async () => {
      await this.api.revoke(g.id, g.version);
      this.revoking.set(null);
    });
  }

  /** Runs a change, then shows the list as it is now (also after someone else's change). */
  private async act(change: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await change();
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
      this.editing.set(null);
      this.revoking.set(null);
    } finally {
      this.busy.set(false);
    }
    await this.load();
  }
}
