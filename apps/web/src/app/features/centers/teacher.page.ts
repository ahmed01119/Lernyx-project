import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TeacherDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { TeacherProfilePicker } from './teacher-profile-picker';
import { type TeacherProfile, TeachersApi } from './teachers.api';

/**
 * One of a center's teachers (M5.2): what they teach, their courses, and suspending or bringing
 * them back. A suspended teacher keeps their history and courses; they stop entering the center.
 */
@Component({
  selector: 'app-teacher-page',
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
    TeacherProfilePicker,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
          'teachers.back' | transloco
        }}
      </a>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (teacher(); as t) {
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <span
              class="flex size-12 flex-none items-center justify-center rounded-full bg-ink text-heading font-semibold text-on-ink"
              aria-hidden="true"
              >{{ (t.fullName ?? '').trim().charAt(0) }}</span
            >
            <div class="flex flex-col gap-1">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="m-0 text-title font-semibold">
                  <bdi>{{ t.fullName }}</bdi>
                </h1>
                <span
                  class="rounded-full px-2.5 py-1 text-tag font-medium"
                  [class]="
                    t.status === 'ACTIVE' ? 'bg-positive-soft text-positive' : 'bg-track text-muted'
                  "
                  data-status
                  >{{ 'teachers.status.' + t.status | transloco }}</span
                >
              </div>
              <span class="num text-caption text-muted">
                <bdi dir="ltr">{{ t.email }}</bdi> ·
                @if (t.status === 'SUSPENDED') {
                  {{ 'teachers.suspendedOn' | transloco: { date: (t.suspendedAt | lxDate) } }}
                } @else {
                  {{ 'teachers.joinedOn' | transloco: { date: (t.joinedAt | lxDate) } }}
                }
              </span>
            </div>
          </div>
          @if (!editing()) {
            <div class="flex flex-wrap gap-2">
              @if (t.status === 'ACTIVE') {
                <button appButton type="button" variant="outline" size="sm" (click)="startEdit(t)">
                  <app-icon name="pencil" [size]="15" />{{ 'teachers.edit' | transloco }}
                </button>
              }
              <button
                appButton
                type="button"
                [variant]="t.status === 'ACTIVE' ? 'ghost' : 'accent'"
                size="sm"
                [loading]="busy()"
                (click)="toggleSuspended(t)"
              >
                <app-icon [name]="t.status === 'ACTIVE' ? 'lock' : 'unlock'" [size]="15" />{{
                  (t.status === 'ACTIVE' ? 'teachers.suspend' : 'teachers.restore') | transloco
                }}
              </button>
            </div>
          }
        </div>

        @if (confirming()) {
          <section
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
            role="alertdialog"
            aria-labelledby="suspend-title"
          >
            <h2 id="suspend-title" class="m-0 text-heading font-semibold">
              {{ 'teachers.suspendTitle' | transloco }}
            </h2>
            <p class="m-0 text-caption text-muted">{{ 'teachers.suspendBody' | transloco }}</p>
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="button"
                variant="accent"
                size="sm"
                [loading]="busy()"
                (click)="suspend(t)"
                data-confirm
              >
                {{ 'teachers.suspend' | transloco }}
              </button>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                (click)="confirming.set(false)"
              >
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </section>
        }

        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'teachers.teaches' | transloco }}</h2>
            @if (editing()) {
              <app-teacher-profile-picker [(value)]="profile" idPrefix="edit" />
              <div class="flex flex-wrap gap-2">
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="save(t)"
                >
                  {{ 'common.save' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="editing.set(false)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            } @else {
              <dl class="m-0 flex flex-col gap-3">
                <div class="flex flex-col gap-1.5">
                  <dt class="text-tag text-muted">{{ 'teachers.form.subjects' | transloco }}</dt>
                  <dd class="m-0 flex flex-wrap gap-1.5">
                    @for (id of t.subjectIds; track id) {
                      <span class="rounded-full bg-row px-2.5 py-1 text-caption">{{
                        taxonomy.subjectName(id)
                      }}</span>
                    } @empty {
                      <span class="text-caption text-muted">{{
                        'teachers.noSubjects' | transloco
                      }}</span>
                    }
                  </dd>
                </div>
                <div class="flex flex-col gap-1.5">
                  <dt class="text-tag text-muted">{{ 'teachers.form.grades' | transloco }}</dt>
                  <dd class="m-0 flex flex-wrap gap-1.5">
                    @for (id of t.gradeLevelIds; track id) {
                      <span class="rounded-full bg-row px-2.5 py-1 text-caption">{{
                        taxonomy.gradeName(id)
                      }}</span>
                    } @empty {
                      <span class="text-caption text-muted">{{
                        'teachers.noGrades' | transloco
                      }}</span>
                    }
                  </dd>
                </div>
              </dl>
            }
          </section>

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <div class="flex items-baseline justify-between gap-2">
              <h2 class="m-0 text-heading font-semibold">{{ 'teachers.courses' | transloco }}</h2>
              <span class="num text-caption text-muted">{{
                t.courses.length | lxCount: 'teachers.courseCount'
              }}</span>
            </div>
            @if (t.courses.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (c of t.courses; track c.id) {
                  <li>
                    <a
                      [routerLink]="['../../courses', c.id]"
                      class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-2.5 text-fg no-underline hover:bg-track"
                      [attr.data-course]="c.title"
                    >
                      <bdi class="truncate text-body">{{ c.title }}</bdi>
                      <span class="flex-none text-tag text-muted">{{
                        'courses.status.' + c.status | transloco
                      }}</span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <app-empty-state
                icon="layers"
                [title]="'teachers.noCourses' | transloco"
                [body]="'teachers.noCoursesBody' | transloco"
              />
            }
          </section>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class TeacherPage implements OnInit {
  private readonly api = inject(TeachersApi);
  protected readonly taxonomy = inject(Taxonomy);
  protected readonly language = inject(LanguageService);

  /** From the address. */
  readonly memberId = input.required<string>();

  protected readonly teacher = signal<TeacherDetail | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal(false);
  protected readonly confirming = signal(false);
  protected readonly busy = signal(false);
  protected readonly profile = signal<TeacherProfile>({ subjectIds: [], gradeLevelIds: [] });

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.teacher.set(await this.api.teacher(this.memberId()));
    } catch (e) {
      this.failed.set(toApiError(e).messageKey);
    }
  }

  protected startEdit(t: TeacherDetail): void {
    this.profile.set({ subjectIds: [...t.subjectIds], gradeLevelIds: [...t.gradeLevelIds] });
    this.error.set(null);
    this.editing.set(true);
  }

  protected async save(t: TeacherDetail): Promise<void> {
    if (await this.run(() => this.api.update(t.memberId!, this.profile()))) {
      this.editing.set(false);
    }
  }

  /** Suspending asks first; bringing back does not. */
  protected async toggleSuspended(t: TeacherDetail): Promise<void> {
    if (t.status === 'ACTIVE') {
      this.confirming.set(true);
      return;
    }
    await this.run(() => this.api.setSuspended(t.memberId!, false));
  }

  protected async suspend(t: TeacherDetail): Promise<void> {
    if (await this.run(() => this.api.setSuspended(t.memberId!, true))) {
      this.confirming.set(false);
    }
  }

  private async run(call: () => Promise<TeacherDetail>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.teacher.set(await call());
      return true;
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
