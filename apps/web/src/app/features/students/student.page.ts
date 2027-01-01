import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  type ExtraAttempt,
  type FollowupDetail,
  type HelpRequestSummary,
  type StudentPage as StudentPageData,
  whatsappLink,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { StudentAssistant } from '../assistant/student-assistant';
import { FollowupCard } from '../followup/followup-card';
import { FollowupApi } from '../followup/followup.api';
import { HelpStatusTag } from '../help/help-thread';
import { StudentDevices } from './student-devices';
import { StudentPerformanceCard } from './student-performance';
import { StudentMarks } from './student-marks';
import { StudentNotes } from './student-notes';
import { StudentPageApi } from './student-page.api';

/** A day on Egypt's calendar shown as that day wherever the page runs. */
const DAY = { dateStyle: 'medium', timeZone: 'UTC' } as const;

/**
 * Everything about one student with this teacher in one place (M4.4b, D94): how to reach them,
 * their courses and how far they got, marks and extra attempts, follow-up, help requests and the
 * team's private notes. Needs `students.view`; each part shows for those who may see it.
 */
@Component({
  selector: 'app-student-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    FollowupCard,
    HelpStatusTag,
    StudentMarks,
    StudentPerformanceCard,
    StudentNotes,
    StudentAssistant,
    StudentDevices,
  ],
  template: `
    <div class="flex flex-col gap-4">
      <a
        [routerLink]="base() + '/students'"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'studentPage.back' | transloco
        }}
      </a>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (page(); as p) {
        <!-- Who the student is and how to reach them -->
        <header class="flex flex-wrap items-center gap-4 rounded-card bg-card p-5 shadow-card">
          <span
            aria-hidden="true"
            class="flex size-12 flex-none items-center justify-center rounded-full bg-ink text-heading font-semibold text-on-ink"
            >{{ p.student.name.charAt(0) }}</span
          >
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <h1 class="m-0 text-title font-semibold break-words">
              <bdi>{{ p.student.name }}</bdi>
            </h1>
            <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
              @if (p.student.email) {
                <bdi dir="ltr">{{ p.student.email }}</bdi>
              }
              <span class="flex items-center gap-1"
                ><app-icon name="play" [size]="13" />{{
                  p.lastWatchedAt
                    ? ('followup.lastWatched' | transloco: { ago: ago(p.lastWatchedAt) })
                    : ('followup.neverWatched' | transloco)
                }}</span
              >
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            @if (whatsapp(); as link) {
              <a
                appButton
                variant="outline"
                size="sm"
                [href]="link"
                target="_blank"
                rel="noopener noreferrer"
                ><app-icon name="chat" [size]="15" class="me-1.5" />{{
                  'followup.whatsapp' | transloco
                }}</a
              >
              <button appButton type="button" variant="ghost" size="sm" (click)="copy()">
                <app-icon [name]="copied() ? 'check' : 'copy'" [size]="15" class="me-1.5" />
                <bdi class="num" dir="ltr">{{ p.student.phone }}</bdi>
              </button>
            } @else {
              <span class="text-tag text-muted">{{ 'followup.noPhone' | transloco }}</span>
            }
          </div>
        </header>

        <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div class="flex min-w-0 flex-col gap-4">
            <!-- Courses and books -->
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'studentPage.courses' | transloco }}
              </h2>
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (c of p.courses; track c.grant.id) {
                  <li class="flex flex-col gap-2 rounded-row bg-row px-3 py-2.5">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span class="min-w-0 flex-1 text-body font-medium"
                        ><bdi>{{ c.grant.target.title }}</bdi></span
                      >
                      <ng-container
                        [ngTemplateOutlet]="ends"
                        [ngTemplateOutletContext]="{ $implicit: c.grant }"
                      />
                    </div>
                    @if (c.lessons) {
                      <div class="flex items-center gap-3">
                        <span
                          class="h-1.5 flex-1 overflow-hidden rounded-full bg-card"
                          aria-hidden="true"
                        >
                          <span
                            class="block h-full rounded-full bg-positive"
                            [style.width.%]="(c.finished / c.lessons) * 100"
                          ></span>
                        </span>
                        <span class="num text-tag text-muted">{{
                          'home.lessonsDone' | transloco: { done: c.finished, total: c.lessons }
                        }}</span>
                      </div>
                    } @else {
                      <span class="text-tag text-muted">{{
                        'studentPage.noLessons' | transloco
                      }}</span>
                    }
                  </li>
                }
                @for (b of p.books; track b.id) {
                  <li
                    class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-row bg-row px-3 py-2.5"
                  >
                    <span
                      class="rounded-full bg-card px-2 py-0.5 text-tag font-medium text-muted"
                      >{{ 'students.kind.BOOK' | transloco }}</span
                    >
                    <span class="min-w-0 flex-1 text-body"
                      ><bdi>{{ b.target.title }}</bdi></span
                    >
                    <ng-container
                      [ngTemplateOutlet]="ends"
                      [ngTemplateOutletContext]="{ $implicit: b }"
                    />
                  </li>
                }
              </ul>
            </section>

            <!-- How they do in a course (M10.2), for those who see marks -->
            @if (canSeeMarks() && p.courses.length && p.student.id !== me()) {
              <app-student-performance
                [studentId]="p.student.id"
                [courses]="p.courses"
                [isOwner]="isOwner()"
              />
            }

            <!-- Marks, and extra attempts -->
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">{{ 'studentPage.marks' | transloco }}</h2>
              <app-student-marks
                [userId]="p.student.id"
                [startOpen]="true"
                [canGrant]="canGrant()"
                (granted)="granted($event)"
              />
              @if (extras().length) {
                <h3 class="m-0 mt-1 text-caption font-semibold">
                  {{ 'studentPage.extras' | transloco }}
                </h3>
                <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                  @for (x of extras(); track x.id) {
                    <li class="flex flex-col gap-0.5 border-s-2 border-line ps-3 text-caption">
                      <span>
                        <span class="font-semibold"
                          ><bdi>{{ x.exam.title }}</bdi></span
                        >
                        ·
                        {{ x.attempts | lxCount: 'studentPage.extraCount' }}
                        @if (x.closesAt) {
                          · {{ 'studentPage.extraUntil' | transloco: { at: when(x.closesAt) } }}
                        }
                      </span>
                      <span class="text-tag text-muted"
                        ><bdi>{{ x.reason }}</bdi> · <bdi>{{ x.by.name }}</bdi> ·
                        <span class="num">{{ when(x.createdAt) }}</span></span
                      >
                    </li>
                  }
                </ul>
              }
            </section>

            @if (canFollow()) {
              <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'studentPage.followup' | transloco }}
                </h2>
                @if (followup(); as f) {
                  <app-followup-card
                    [student]="f"
                    [startOpen]="true"
                    [linkName]="false"
                    [canManage]="canManageFollowup()"
                    [isOwner]="isOwner()"
                    [me]="me()"
                  />
                } @else if (followupLoaded()) {
                  <p class="m-0 text-caption text-muted">
                    {{ 'studentPage.noFollowup' | transloco }}
                  </p>
                } @else {
                  <app-skeleton-rows [rows]="2" />
                }
              </section>
            }
          </div>

          <div class="flex min-w-0 flex-col gap-4">
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-col gap-0.5">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'studentPage.notes.title' | transloco }}
                </h2>
                <span class="text-tag text-muted">{{ 'studentPage.notes.hint' | transloco }}</span>
              </div>
              <app-student-notes
                [studentId]="p.student.id"
                [canManage]="canNote()"
                [isOwner]="isOwner()"
                [me]="me()"
              />
            </section>

            <app-student-assistant [studentId]="p.student.id" [isOwner]="isOwner()" />

            @if (canSeeDevices()) {
              <app-student-devices [studentId]="p.student.id" [canRemove]="canRemoveDevices()" />
            }

            @if (canHelp()) {
              <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'studentPage.help' | transloco }}
                </h2>
                @if (help(); as list) {
                  @if (!list.length) {
                    <p class="m-0 text-caption text-muted">
                      {{ 'studentPage.noHelp' | transloco }}
                    </p>
                  }
                  <ul class="m-0 flex list-none flex-col gap-1 p-0">
                    @for (h of list; track h.id) {
                      <li>
                        <a
                          [routerLink]="base() + '/help/' + h.id"
                          class="flex items-center gap-3 rounded-row px-2 py-2 text-fg no-underline hover:bg-row"
                        >
                          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                            <bdi class="truncate text-caption font-medium">{{ h.about.title }}</bdi>
                            <span class="num text-tag text-muted">{{ h.createdAt | lxDate }}</span>
                          </span>
                          <app-help-status [status]="h.status" side="team" />
                        </a>
                      </li>
                    }
                  </ul>
                } @else {
                  <app-skeleton-rows [rows]="2" />
                }
              </section>
            }
          </div>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>

    <ng-template #ends let-g>
      @if (!g.current) {
        <span
          class="num rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
          >{{ 'students.endedOn' | transloco: { date: (g.endsOn | lxDate: day) } }}</span
        >
      } @else if (g.endsOn) {
        <span class="num text-caption text-muted">{{
          'students.until' | transloco: { date: (g.endsOn | lxDate: day) }
        }}</span>
      } @else {
        <span class="text-caption text-muted">{{ 'students.forever' | transloco }}</span>
      }
    </ng-template>
  `,
})
export class StudentPage {
  private readonly api = inject(StudentPageApi);
  private readonly followups = inject(FollowupApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);

  /** The student's id, from the route. */
  readonly id = input.required<string>();

  protected readonly day = DAY;
  protected readonly page = signal<StudentPageData | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly extras = signal<ExtraAttempt[]>([]);
  protected readonly followup = signal<FollowupDetail | null>(null);
  protected readonly followupLoaded = signal(false);
  protected readonly help = signal<HelpRequestSummary[] | null>(null);
  protected readonly copied = signal(false);

  protected readonly base = computed(() => `/w/${this.workspace.access()?.workspace.slug ?? ''}`);
  protected readonly me = computed(() => this.auth.user()?.id ?? '');
  protected readonly isOwner = computed(() => !!this.workspace.access()?.workspace.isOwner);
  protected readonly canGrant = computed(() => this.workspace.can('assessment.attempt.grant'));
  protected readonly canSeeMarks = computed(() => this.workspace.can('assessment.result.view'));
  protected readonly canNote = computed(() => this.workspace.can('students.notes.manage'));
  protected readonly canFollow = computed(() => this.workspace.can('learning.alert.view'));
  protected readonly canManageFollowup = computed(() =>
    this.workspace.can('learning.followup.manage'),
  );
  protected readonly canHelp = computed(() => this.workspace.can('support.ticket.view'));
  protected readonly canSeeDevices = computed(() => this.workspace.can('students.device.view'));
  protected readonly canRemoveDevices = computed(() =>
    this.workspace.can('students.device.remove'),
  );
  protected readonly whatsapp = computed(() => whatsappLink(this.page()?.student.phone ?? null));

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    const id = this.id();
    this.loadError.set(null);
    this.page.set(null);
    this.followup.set(null);
    this.followupLoaded.set(false);
    this.help.set(null);
    try {
      this.page.set(await this.api.page(id));
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
      return;
    }
    void this.api.extraAttempts(id).then(
      (list) => this.extras.set(list),
      () => this.extras.set([]),
    );
    if (this.canFollow()) {
      // A student with no alert here yet has nothing to follow up: the list answers 404.
      void this.followups.detail(id).then(
        (d) => {
          this.followup.set(d);
          this.followupLoaded.set(true);
        },
        () => this.followupLoaded.set(true),
      );
    }
    if (this.canHelp()) {
      void this.api.help(id).then(
        (list) => this.help.set(list),
        () => this.help.set([]),
      );
    }
  }

  protected granted(extra: ExtraAttempt): void {
    this.extras.update((list) => [extra, ...list]);
  }

  protected async copy(): Promise<void> {
    const phone = this.page()?.student.phone;
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Copying can be refused (no permission); the number stays on screen to read.
    }
  }

  protected ago(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }

  protected when(at: string): string {
    return this.language.formatDate(at, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Cairo',
    });
  }
}
