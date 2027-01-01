import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ASSIGNMENT_LIMITS, HAND_IN_ACCEPT, type StudentAssignment } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { PhotoButton } from '../../shared/ui/photo-button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { HandInApi } from '../assignments/assignments.api';
import { HandInFiles } from '../assignments/hand-in-files';
import { PublicFrame } from '../public/public-frame';
import { TakeApi } from './take.api';

interface Picked {
  file: File;
  /** A local address for a picture's preview; revoked when it goes. */
  preview: string | null;
}

const ACCEPTED = new Set(HAND_IN_ACCEPT.split(','));

/**
 * An assignment's page for a student, /t/:slug/c/:courseId/h/:assignmentId (M3.5a): what to do,
 * the due time, and the answer sheet sent as up to 5 pictures or PDFs. It can be sent again until
 * the teacher marks it; then the marks and the teacher's note show. A questions assignment
 * (M3.5b) is answered on the exam's answering page; its answers may change until the due time,
 * and its mark and right answers show after it (D90).
 */
@Component({
  selector: 'app-student-assignment-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PhotoButton,
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    HandInFiles,
    PublicFrame,
  ],
  host: { class: 'block' },
  template: `
    <app-public-frame>
      @if (loading() && !assignment()) {
        <section class="mx-auto mt-4 w-full max-w-3xl rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (missing()) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-empty-state
            icon="homework"
            [title]="'assignments.take.missing' | transloco"
            [body]="'assignments.take.missingBody' | transloco"
          >
            <a appButton variant="ink" size="sm" [routerLink]="['/t', slug(), 'c', courseId()]">{{
              'learn.toCourse' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (assignment(); as x) {
        <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
          <a
            [routerLink]="['/t', slug(), 'c', x.course.id]"
            class="mt-2 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
              x.course.title
            }}</bdi>
          </a>

          @if (x.preview) {
            <p
              class="m-0 flex items-center gap-2 rounded-row bg-card px-4 py-2.5 text-caption text-muted shadow-card"
            >
              <app-icon name="eye" [size]="16" />{{ 'assignments.take.previewNote' | transloco }}
            </p>
          }

          <header class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
            <div class="flex flex-col gap-1">
              <span class="text-caption text-muted"
                ><bdi>{{ x.unitTitle }}</bdi></span
              >
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ x.title }}</bdi>
              </h1>
            </div>
            <div class="num flex flex-wrap gap-2 text-caption">
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="homework" [size]="14" />{{
                  (x.questions ? 'assignments.q.kind' : 'assignments.take.sheet') | transloco
                }}
              </span>
              @if (x.questions; as q) {
                <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                  <app-icon name="exam" [size]="14" />{{
                    q.questionCount | lxCount: 'exams.questionCount'
                  }}
                </span>
              }
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="star" [size]="14" />{{ x.maxScore | lxCount: 'exams.pointCount' }}
              </span>
              <span
                class="flex items-center gap-1.5 rounded-full px-3 py-1"
                [class]="x.lateNow && !x.handIn ? 'bg-accent-soft text-accent-text' : 'bg-row'"
              >
                <app-icon name="calendar" [size]="14" />{{
                  x.dueAt
                    ? ('assignments.dueOn' | transloco: { when: (x.dueAt | lxDate: when) })
                    : ('assignments.noDue' | transloco)
                }}
              </span>
            </div>
            @if (x.instructions) {
              <p class="m-0 text-body whitespace-pre-line">
                <bdi>{{ x.instructions }}</bdi>
              </p>
            }
            @if (x.questions) {
              <p class="m-0 flex items-start gap-2 text-caption text-muted">
                <app-icon name="eye" [size]="14" class="mt-0.5 flex-none" />{{
                  (x.dueAt ? 'assignments.q.rule' : 'assignments.q.finalRule') | transloco
                }}
              </p>
            }
            @if (x.dueAt) {
              <p class="m-0 flex items-center gap-2 text-caption text-muted">
                <app-icon name="clock" [size]="14" />{{
                  (x.acceptLate ? 'assignments.take.lateRule' : 'assignments.take.closedRule')
                    | transloco
                }}
              </p>
            }

            @if (x.locked) {
              <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                <span class="flex flex-1 items-center gap-2 text-caption text-muted">
                  <app-icon name="lock" [size]="16" />{{ 'assignments.take.locked' | transloco }}
                </span>
                <a
                  appButton
                  variant="ink"
                  size="sm"
                  [routerLink]="['/t', slug(), 'c', x.course.id]"
                  >{{ 'learn.toCourse' | transloco }}</a
                >
              </div>
            } @else if (x.waitsFor; as w) {
              <!-- A fixed order (M3.4): something before it is not finished. -->
              <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                <span class="flex flex-1 items-center gap-2 text-caption text-muted">
                  <app-icon name="lock" [size]="16" /><span>{{
                    (w.kind === 'EXAM' ? 'learn.order.bodyExam' : 'learn.order.bodyLesson')
                      | transloco: { title: w.title }
                  }}</span>
                </span>
                <a
                  appButton
                  variant="ink"
                  size="sm"
                  [routerLink]="[
                    '/t',
                    slug(),
                    'c',
                    x.course.id,
                    w.kind === 'EXAM' ? 'e' : 'l',
                    w.id,
                  ]"
                  >{{
                    (w.kind === 'EXAM' ? 'learn.order.toExam' : 'learn.order.toLesson') | transloco
                  }}</a
                >
              </div>
            }
          </header>

          @if (x.questions; as q) {
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
              @if (q.sent; as s) {
                <div class="flex flex-wrap items-center gap-3">
                  <h2 class="m-0 flex-1 text-heading font-semibold">
                    {{ 'assignments.q.sent' | transloco }}
                  </h2>
                  @if (s.late) {
                    <span
                      class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
                      >{{ 'assignments.late' | transloco }}</span
                    >
                  }
                  @if (s.revealed && s.pendingEssays) {
                    <span
                      class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium text-muted"
                      >{{ 'assignments.take.waiting' | transloco }}</span
                    >
                  }
                </div>
                <span class="num text-caption text-muted">{{
                  'assignments.sentOn' | transloco: { when: (s.submittedAt | lxDate: when) }
                }}</span>
                @if (s.revealed) {
                  <div class="flex flex-wrap items-center gap-4 rounded-row bg-row p-4">
                    <span class="num flex-1 text-kpi font-semibold"
                      >{{ s.score | lxNumber }}
                      <span class="text-body font-normal text-muted"
                        >/ {{ x.maxScore | lxNumber }}</span
                      ></span
                    >
                    <a
                      appButton
                      variant="ink"
                      size="sm"
                      [routerLink]="['/t', slug(), 'c', x.course.id, 'e', x.id, 'r', s.attemptId]"
                    >
                      <app-icon name="eye" [size]="16" />{{ 'assignments.q.review' | transloco }}
                    </a>
                  </div>
                  @if (s.pendingEssays) {
                    <span class="num text-caption text-muted">{{
                      'exams.take.pendingNote'
                        | transloco: { n: (s.pendingEssays | lxCount: 'exams.take.essayCount') }
                    }}</span>
                  }
                } @else {
                  <p class="m-0 flex items-start gap-2 rounded-row bg-row px-4 py-3 text-caption">
                    <app-icon name="clock" [size]="15" class="mt-0.5 flex-none" /><span
                      class="num"
                      >{{
                        'assignments.q.markAfter' | transloco: { when: (x.dueAt | lxDate: when) }
                      }}</span
                    >
                  </p>
                }
                @if (s.canChange) {
                  <div class="flex flex-wrap items-center gap-3">
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      [loading]="starting()"
                      (click)="answer()"
                    >
                      <app-icon name="pencil" [size]="16" />{{ 'assignments.q.change' | transloco }}
                    </button>
                    <span class="num text-caption text-muted">{{
                      'assignments.q.changeUntil' | transloco: { when: (x.dueAt | lxDate: when) }
                    }}</span>
                  </div>
                } @else if (!s.revealed && !x.preview) {
                  <p class="m-0 flex items-center gap-2 text-caption text-muted">
                    <app-icon name="lock" [size]="15" />{{ 'assignments.q.markedLock' | transloco }}
                  </p>
                }
              } @else if (q.canAnswer) {
                @if (x.lateNow && !q.openAttemptId) {
                  <p
                    class="m-0 flex items-center gap-2 rounded-row bg-accent-soft px-4 py-2.5 text-caption text-accent-text"
                  >
                    <app-icon name="clock" [size]="15" />{{ 'assignments.q.lateStart' | transloco }}
                  </p>
                }
                <button
                  appButton
                  type="button"
                  variant="accent"
                  class="self-start"
                  [loading]="starting()"
                  (click)="answer()"
                >
                  <app-icon name="exam" [size]="16" />{{
                    (q.openAttemptId ? 'assignments.q.resume' : 'assignments.q.start') | transloco
                  }}
                </button>
              } @else if (!x.preview && !x.locked && !x.waitsFor) {
                <p class="m-0 flex items-center gap-2 text-caption text-muted">
                  <app-icon name="lock" [size]="16" />{{ 'assignments.take.closed' | transloco }}
                </p>
              } @else {
                <span class="num text-caption text-muted">{{
                  q.totalPoints | lxCount: 'exams.pointCount'
                }}</span>
              }
              @if (startError(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
            </section>
          }

          @if (x.handIn; as h) {
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
              <div class="flex flex-wrap items-center gap-3">
                <h2 class="m-0 flex-1 text-heading font-semibold">
                  {{ 'assignments.take.myHandIn' | transloco }}
                </h2>
                @if (h.late) {
                  <span
                    class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
                    >{{ 'assignments.late' | transloco }}</span
                  >
                }
                @if (h.markedAt) {
                  <span
                    class="rounded-full bg-positive-soft px-2.5 py-0.5 text-tag font-medium text-positive"
                    >{{ 'assignments.take.marked' | transloco }}</span
                  >
                } @else {
                  <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium text-muted">{{
                    'assignments.take.waiting' | transloco
                  }}</span>
                }
              </div>
              @if (h.markedAt) {
                <div class="flex flex-col gap-2 rounded-row bg-row p-4">
                  <span class="num text-kpi font-semibold"
                    >{{ h.score | lxNumber }}
                    <span class="text-body font-normal text-muted"
                      >/ {{ x.maxScore | lxNumber }}</span
                    ></span
                  >
                  @if (h.note) {
                    <p class="m-0 text-body whitespace-pre-line">
                      <span class="font-semibold"
                        >{{ 'assignments.take.note' | transloco }} </span><bdi>{{ h.note }}</bdi>
                    </p>
                  }
                </div>
              }
              <span class="num text-caption text-muted">{{
                'assignments.sentOn' | transloco: { when: (h.submittedAt | lxDate: when) }
              }}</span>
              <app-hand-in-files [files]="h.files" [open]="open" />
            </section>
          }

          @if (x.canHandIn) {
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
              <div class="flex flex-col gap-1">
                <h2 class="m-0 text-heading font-semibold">
                  {{
                    (x.handIn ? 'assignments.take.sendAgain' : 'assignments.take.send') | transloco
                  }}
                </h2>
                <p class="m-0 text-caption text-muted">
                  {{
                    'assignments.take.pickHint'
                      | transloco: { n: limits.files, mb: limits.fileBytes / 1024 / 1024 }
                  }}
                  @if (x.handIn) {
                    {{ 'assignments.take.replaceHint' | transloco }}
                  }
                </p>
              </div>

              <label
                class="flex cursor-pointer flex-col items-center gap-2 rounded-row border border-dashed border-line px-4 py-6 text-center hover:border-ink"
              >
                <app-icon name="upload" [size]="24" class="text-muted" />
                <span class="text-body font-medium">{{ 'assignments.take.pick' | transloco }}</span>
                <span class="text-caption text-muted">{{
                  'assignments.take.pickTypes' | transloco
                }}</span>
                <input
                  type="file"
                  class="sr-only"
                  multiple
                  [accept]="accept"
                  [disabled]="sending() || picked().length >= limits.files"
                  (change)="pick($any($event.target))"
                />
              </label>
              <app-photo-button
                [disabled]="sending() || picked().length >= limits.files"
                (photo)="add([$event])"
                (refused)="pickError.set($event)"
              />

              @if (picked().length) {
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (p of picked(); track p; let i = $index) {
                    <li class="flex items-center gap-3 rounded-row bg-row px-3 py-2">
                      @if (p.preview) {
                        <img
                          [src]="p.preview"
                          alt=""
                          class="size-12 flex-none rounded-row bg-white object-cover"
                        />
                      } @else {
                        <span
                          class="flex size-12 flex-none items-center justify-center rounded-row bg-card text-muted"
                        >
                          <app-icon name="file" [size]="20" />
                        </span>
                      }
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate text-caption font-medium" dir="auto">{{
                          p.file.name
                        }}</span>
                        <span class="num self-start text-tag text-muted" dir="ltr">{{
                          size(p.file.size)
                        }}</span>
                      </span>
                      <button
                        type="button"
                        class="lx-icon-btn flex-none"
                        [disabled]="sending()"
                        [attr.aria-label]="'assignments.take.remove' | transloco"
                        [title]="'assignments.take.remove' | transloco"
                        (click)="unpick(i)"
                      >
                        <app-icon name="close" [size]="16" />
                      </button>
                    </li>
                  }
                </ul>
              }

              @if (pickError(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">
                  {{ e | transloco: { n: limits.files, mb: limits.fileBytes / 1024 / 1024 } }}
                </p>
              }
              @if (x.lateNow) {
                <p
                  class="m-0 flex items-center gap-2 rounded-row bg-accent-soft px-4 py-2.5 text-caption text-accent-text"
                >
                  <app-icon name="clock" [size]="15" />{{ 'assignments.take.lateNow' | transloco }}
                </p>
              }
              <div class="flex flex-wrap items-center gap-3">
                <button
                  appButton
                  type="button"
                  variant="accent"
                  [disabled]="!picked().length"
                  [loading]="sending()"
                  (click)="send()"
                >
                  <app-icon name="upload" [size]="16" />{{
                    (x.handIn ? 'assignments.take.sendAgainButton' : 'assignments.take.sendButton')
                      | transloco
                  }}
                </button>
                @if (picked().length) {
                  <span class="num text-caption text-muted">{{
                    picked().length | lxCount: 'assignments.fileCount'
                  }}</span>
                }
              </div>
              @if (sendError(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
            </section>
          } @else if (closed()) {
            <p
              class="m-0 flex items-center gap-2 rounded-card bg-card px-6 py-4 text-caption text-muted shadow-card"
            >
              <app-icon name="lock" [size]="16" />{{ 'assignments.take.closed' | transloco }}
            </p>
          }
          @if (sent()) {
            <p class="sr-only" role="status">{{ 'assignments.take.sent' | transloco }}</p>
          }
        </div>
      }
    </app-public-frame>
  `,
})
export class StudentAssignmentPage {
  private readonly api = inject(HandInApi);
  private readonly take = inject(TakeApi);
  private readonly router = inject(Router);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly assignmentId = input.required<string>();

  protected readonly limits = ASSIGNMENT_LIMITS;
  protected readonly accept = HAND_IN_ACCEPT;
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly assignment = signal<StudentAssignment | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly picked = signal<Picked[]>([]);
  protected readonly pickError = signal<string | null>(null);
  protected readonly sending = signal(false);
  protected readonly sendError = signal<string | null>(null);
  protected readonly sent = signal(false);
  protected readonly starting = signal(false);
  protected readonly startError = signal<string | null>(null);
  protected readonly open = (fileId: string) =>
    this.api.fileUrl(this.slug(), this.assignmentId(), fileId);

  /** Past a due time the teacher closed, and nothing sent that waits to be marked. */
  protected readonly closed = computed(() => {
    const x = this.assignment();
    return (
      !!x &&
      !x.questions &&
      !x.preview &&
      !x.locked &&
      !x.waitsFor &&
      !x.handIn?.markedAt &&
      !x.canHandIn
    );
  });

  constructor() {
    effect(() => {
      void [this.slug(), this.assignmentId()];
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.missing.set(false);
    this.loadError.set(null);
    try {
      const x = await this.api.get(this.slug(), this.assignmentId());
      this.assignment.set(x);
      document.title = `${x.title} · ${x.course.title}`;
    } catch (e) {
      const error = toApiError(e);
      this.assignment.set(null);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected pick(field: HTMLInputElement): void {
    const chosen = [...(field.files ?? [])];
    field.value = '';
    this.add(chosen);
  }

  protected add(chosen: File[]): void {
    this.pickError.set(null);
    const room = ASSIGNMENT_LIMITS.files - this.picked().length;
    if (chosen.length > room) this.pickError.set('assignments.take.tooMany');
    const fits: Picked[] = [];
    for (const file of chosen.slice(0, room)) {
      if (!ACCEPTED.has(file.type)) {
        this.pickError.set('assignments.take.badType');
      } else if (file.size > ASSIGNMENT_LIMITS.fileBytes) {
        this.pickError.set('assignments.take.tooLarge');
      } else {
        fits.push({
          file,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        });
      }
    }
    this.picked.update((p) => [...p, ...fits]);
  }

  protected unpick(index: number): void {
    const gone = this.picked()[index];
    if (gone?.preview) URL.revokeObjectURL(gone.preview);
    this.picked.update((p) => p.filter((_, i) => i !== index));
    this.pickError.set(null);
  }

  protected async send(): Promise<void> {
    const files = this.picked().map((p) => p.file);
    if (!files.length || this.sending()) return;
    this.sending.set(true);
    this.sendError.set(null);
    this.sent.set(false);
    try {
      this.assignment.set(await this.api.send(this.slug(), this.assignmentId(), files));
      this.clear();
      this.sent.set(true);
    } catch (e) {
      const error = toApiError(e);
      this.sendError.set(error.messageKey);
      // Marked or closed meanwhile: show the page as it is now.
      if (['HAND_IN_MARKED', 'ASSIGNMENT_CLOSED', 'ORDER_LOCKED'].includes(error.code)) {
        void this.load();
      }
    } finally {
      this.sending.set(false);
    }
  }

  /** Starts, resumes or opens the answers again (M3.5b), on the exam's answering page. */
  protected async answer(): Promise<void> {
    const x = this.assignment();
    if (!x?.questions || this.starting()) return;
    this.starting.set(true);
    this.startError.set(null);
    try {
      const attemptId = x.questions.openAttemptId ?? (await this.take.start(this.slug(), x.id)).id;
      await this.router.navigate(['/t', this.slug(), 'c', x.course.id, 'e', x.id, 'a', attemptId]);
    } catch (e) {
      const error = toApiError(e);
      this.startError.set(error.messageKey);
      if (['HAND_IN_MARKED', 'ASSIGNMENT_CLOSED', 'ORDER_LOCKED'].includes(error.code)) {
        void this.load();
      }
    } finally {
      this.starting.set(false);
    }
  }

  protected size(bytes: number): string {
    return bytes >= 1024 * 1024
      ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  private clear(): void {
    for (const p of this.picked()) if (p.preview) URL.revokeObjectURL(p.preview);
    this.picked.set([]);
  }
}
