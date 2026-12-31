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
import { LessonAssistant } from '../assistant/lesson-assistant';
import { AskHelp } from '../help/ask-help';
import { FaqList } from '../help/faq-list';
import { RouterLink } from '@angular/router';
import type { HeartbeatResult, LearnLesson, LessonKind, OrderStep } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxBytesPipe, LxDurationPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { NATIVE_APP } from '../../core/native/native-app';
import { Outside } from '../../core/native/outside';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PublicFrame } from '../public/public-frame';
import { LearnApi } from './learn.api';
import { itemIcon, itemSegment } from './item-path';
import { VideoPlayer } from './video-player';

/**
 * Watching a lesson, /t/:slug/c/:courseId/l/:lessonId (M1.5a): its videos, files, and the course
 * outline with what is done. Students open free lessons until purchases arrive (M2); the teacher's
 * team opens any lesson as a preview that is not counted.
 */
@Component({
  selector: 'app-lesson-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AskHelp,
    LessonAssistant,
    FaqList,
    RouterLink,
    TranslocoPipe,
    LxBytesPipe,
    LxDurationPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
    VideoPlayer,
  ],
  host: { class: 'block' },
  template: `
    <app-public-frame>
      @if (loading() && !page()) {
        <section class="mt-4 rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      } @else if (state() === 'missing' || state() === 'locked') {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-empty-state
            [icon]="state() === 'locked' ? 'lock' : 'alert'"
            [title]="
              (state() !== 'locked' ? 'learn.missing' : native ? 'app.notHeld' : 'learn.locked')
                | transloco
            "
            [body]="
              (state() !== 'locked'
                ? 'learn.missingBody'
                : native
                  ? 'app.notHeldBody'
                  : 'learn.lockedBody'
              ) | transloco
            "
          >
            <a appButton variant="ink" size="sm" [routerLink]="['/t', slug(), 'c', courseId()]">{{
              'learn.toCourse' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (waitsFor(); as w) {
        <!-- A fixed order (M3.4): something before this lesson is not finished. -->
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-empty-state
            icon="lock"
            [title]="'learn.order.title' | transloco"
            [body]="
              (w.kind === 'EXAM' ? 'learn.order.bodyExam' : 'learn.order.bodyLesson')
                | transloco: { title: w.title }
            "
          >
            <div class="flex flex-wrap justify-center gap-2">
              <a
                appButton
                variant="ink"
                size="sm"
                [routerLink]="['/t', slug(), 'c', courseId(), w.kind === 'EXAM' ? 'e' : 'l', w.id]"
                >{{
                  (w.kind === 'EXAM' ? 'learn.order.toExam' : 'learn.order.toLesson') | transloco
                }}</a
              >
              <a
                appButton
                variant="ghost"
                size="sm"
                [routerLink]="['/t', slug(), 'c', courseId()]"
                >{{ 'learn.toCourse' | transloco }}</a
              >
            </div>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(slug(), lessonId())" />
        </section>
      } @else if (page(); as p) {
        <a
          [routerLink]="['/t', slug(), 'c', p.course.id]"
          class="mt-2 mb-4 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
            p.course.title
          }}</bdi>
        </a>

        @if (p.preview) {
          <p
            class="m-0 mb-4 flex items-center gap-2 rounded-row bg-card px-4 py-2.5 text-caption text-muted shadow-card"
          >
            <app-icon name="eye-off" [size]="16" />{{ 'learn.previewNote' | transloco }}
          </p>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div class="flex min-w-0 flex-col gap-5">
            @if (p.videos.length) {
              <!-- Keyed by the video, so another video gets a fresh player and watch session. -->
              @for (v of currentVideos(); track v.id) {
                @defer (on idle) {
                  <app-video-player
                    [slug]="slug()"
                    [video]="v"
                    [dir]="language.dir()"
                    (counted)="onProgress(v.id, $event)"
                  />
                } @placeholder {
                  <div class="aspect-video w-full rounded-card bg-black"></div>
                }
              }
              @if (currentVideo(); as cv) {
                @if (cv.orderLocked && cv.waitsFor; as w) {
                  <!-- A fixed order (M3.4b): this part waits for an exam or the parts before it. -->
                  <div
                    class="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-card bg-card p-6 text-center shadow-card"
                  >
                    <span class="grid size-12 place-items-center rounded-full bg-row">
                      <app-icon name="lock" [size]="20" />
                    </span>
                    <p class="m-0 max-w-sm text-body">
                      {{
                        (w.kind === 'EXAM'
                          ? 'learn.order.partAfterExam'
                          : 'learn.order.partAfterParts'
                        ) | transloco: { title: w.title }
                      }}
                    </p>
                    @if (w.kind === 'EXAM') {
                      <a
                        appButton
                        variant="ink"
                        size="sm"
                        [routerLink]="['/t', slug(), 'c', p.course.id, 'e', w.id]"
                        >{{ 'learn.order.toExam' | transloco }}</a
                      >
                    }
                  </div>
                }
                <!-- Exams the teacher placed after this part (M3.4b). -->
                @for (x of cv.examsAfter; track x.id) {
                  <div
                    class="flex flex-wrap items-center gap-3 rounded-card bg-card p-4 shadow-card"
                  >
                    <span
                      class="grid size-10 flex-none place-items-center rounded-full"
                      [class]="
                        x.completed
                          ? 'bg-positive-soft text-positive'
                          : 'bg-accent-soft text-accent-text'
                      "
                    >
                      <app-icon [name]="x.completed ? 'check' : 'exam'" [size]="18" />
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="text-tag text-muted">{{
                        'learn.examAfterPart' | transloco
                      }}</span>
                      <span class="text-body font-semibold break-words"
                        ><bdi>{{ x.title }}</bdi></span
                      >
                    </span>
                    @if (x.orderLocked) {
                      <span class="flex items-center gap-1.5 text-caption text-muted">
                        <app-icon name="lock" [size]="14" />{{
                          'learn.order.examAfterLocked' | transloco
                        }}
                      </span>
                    } @else {
                      <a
                        appButton
                        [variant]="x.completed ? 'ghost' : 'ink'"
                        size="sm"
                        [routerLink]="['/t', slug(), 'c', p.course.id, 'e', x.id]"
                        >{{ (x.completed ? 'learn.examDone' : 'learn.examOpen') | transloco }}</a
                      >
                    }
                  </div>
                }
              }
              @if (p.videos.length > 1) {
                <div class="flex flex-wrap gap-2" role="tablist">
                  @for (v of p.videos; track v.id; let i = $index) {
                    <button
                      type="button"
                      role="tab"
                      class="flex cursor-pointer items-center gap-2 rounded-full border-0 px-3 py-1.5 text-caption font-medium"
                      [class]="
                        v.id === currentVideo()?.id ? 'bg-ink text-on-ink' : 'bg-row text-fg'
                      "
                      [attr.aria-selected]="v.id === currentVideo()?.id"
                      (click)="videoId.set(v.id)"
                    >
                      <app-icon
                        [name]="v.orderLocked ? 'lock' : v.percent >= 90 ? 'check' : 'film'"
                        [size]="14"
                      />
                      <span class="num">{{ 'learn.partN' | transloco: { n: i + 1 } }}</span>
                      <span class="num opacity-70">{{ v.durationSeconds | lxDuration }}</span>
                    </button>
                    @for (x of v.examsAfter; track x.id) {
                      <a
                        class="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-caption font-medium no-underline"
                        [class]="
                          x.completed
                            ? 'bg-positive-soft text-positive'
                            : 'bg-accent-soft text-accent-text'
                        "
                        [routerLink]="
                          x.orderLocked ? null : ['/t', slug(), 'c', p.course.id, 'e', x.id]
                        "
                        [attr.aria-disabled]="x.orderLocked || null"
                      >
                        <app-icon
                          [name]="x.orderLocked ? 'lock' : x.completed ? 'check' : 'exam'"
                          [size]="14"
                        />
                        <bdi class="max-w-40 truncate">{{ x.title }}</bdi>
                      </a>
                    }
                  }
                </div>
              }
            }

            <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
              <span class="text-caption text-muted"
                ><bdi>{{ p.lesson.unitTitle }}</bdi></span
              >
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ p.lesson.title }}</bdi>
              </h1>
              @if (!p.preview) {
                <div class="flex items-center gap-3">
                  <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-row">
                    <span
                      class="block h-full rounded-full bg-positive transition-[width] duration-500"
                      [style.width.%]="p.lesson.percent"
                    ></span>
                  </span>
                  <span
                    class="num flex items-center gap-1 text-caption font-medium"
                    [class]="p.lesson.completed ? 'text-positive' : 'text-muted'"
                    aria-live="polite"
                  >
                    @if (p.lesson.completed) {
                      <app-icon name="check" [size]="14" />{{ 'learn.done' | transloco }}
                    } @else {
                      {{ p.lesson.percent }}%
                    }
                  </span>
                </div>
              }
              @if (p.lesson.description) {
                <p class="m-0 text-body whitespace-pre-line">
                  <bdi>{{ p.lesson.description }}</bdi>
                </p>
              }
              @if (!p.videos.length && !p.documents.length) {
                <p class="m-0 text-caption text-muted">{{ 'learn.empty' | transloco }}</p>
              }
              @if (!p.preview) {
                <!-- Common questions (M10.1), read before asking a new one. -->
                <app-faq-list
                  class="border-t border-line pt-3"
                  [slug]="slug()"
                  [where]="faqWhere()"
                />
                <!-- The assistant explains the lesson (M10.4b), where it is offered. -->
                @if (!native) {
                  <app-lesson-assistant
                    class="border-t border-line pt-3"
                    [slug]="slug()"
                    [lessonId]="lessonId()"
                  />
                }
                <!-- Help requests (M4.3): asked from where the question came up. -->
                <app-ask-help
                  class="border-t border-line pt-3"
                  [slug]="slug()"
                  [target]="askTarget()"
                />
              }
            </section>

            @if (p.documents.length) {
              <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
                <h2 class="m-0 text-heading font-semibold">{{ 'learn.files' | transloco }}</h2>
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (d of p.documents; track d.id) {
                    <li class="flex items-center gap-3 rounded-row bg-row p-2.5">
                      <span
                        class="flex size-9 flex-none items-center justify-center rounded-full bg-card"
                      >
                        <app-icon name="file" [size]="16" />
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate text-caption font-medium"
                          ><bdi>{{ d.fileName }}</bdi></span
                        >
                        <span class="num text-tag text-muted">{{ d.sizeBytes | lxBytes }}</span>
                      </span>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [loading]="opening() === d.id"
                        (click)="openFile(d.id)"
                      >
                        <app-icon name="external-link" [size]="15" />{{ 'learn.open' | transloco }}
                      </button>
                    </li>
                  }
                </ul>
                @if (!p.videos.length && !p.preview) {
                  <div class="flex flex-wrap items-center gap-3 border-t border-line pt-3">
                    <button
                      appButton
                      type="button"
                      variant="ink"
                      size="sm"
                      [disabled]="p.lesson.completed"
                      [loading]="finishing()"
                      (click)="finish()"
                    >
                      <app-icon name="check" [size]="15" />{{
                        (p.lesson.completed ? 'learn.done' : 'learn.finish') | transloco
                      }}
                    </button>
                  </div>
                }
              </section>
            }
            @if (actionError(); as e) {
              <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
            }

            <nav class="flex justify-between gap-3">
              @if (p.previousId) {
                <a
                  appButton
                  variant="ghost"
                  size="sm"
                  [routerLink]="['/t', slug(), 'c', p.course.id, 'l', p.previousId]"
                >
                  <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
                    'learn.previous' | transloco
                  }}
                </a>
              } @else {
                <span></span>
              }
              @if (nextItem(); as n) {
                @if (n.orderLocked) {
                  <!-- A fixed order (M3.4): opens once this lesson is finished. -->
                  <span class="flex items-center gap-1.5 text-caption text-muted">
                    <app-icon name="lock" [size]="14" />{{ 'learn.order.nextLocked' | transloco }}
                  </span>
                } @else {
                  <a
                    appButton
                    variant="ink"
                    size="sm"
                    [routerLink]="['/t', slug(), 'c', p.course.id, seg(n.kind), n.id]"
                  >
                    {{ nextLabel(n.kind) | transloco
                    }}<app-icon name="arrow-back" [size]="15" class="ltr:-scale-x-100" />
                  </a>
                }
              }
            </nav>
          </div>

          <!-- Course outline -->
          <aside
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto"
          >
            <h2 class="m-0 text-body font-semibold">{{ 'courses.outline' | transloco }}</h2>
            @for (unit of p.outline; track unit.id) {
              <div class="flex flex-col gap-1">
                <h3 class="m-0 text-caption font-semibold text-muted">
                  <bdi>{{ unit.title }}</bdi>
                </h3>
                <ol class="m-0 flex list-none flex-col gap-0.5 p-0">
                  @for (l of unit.lessons; track l.id) {
                    <li>
                      @if (l.canWatch && !l.orderLocked) {
                        <a
                          [routerLink]="['/t', slug(), 'c', p.course.id, seg(l.kind), l.id]"
                          class="flex items-center gap-2 rounded-row px-2.5 py-2 text-caption text-fg no-underline hover:bg-row"
                          [class.bg-row]="l.id === p.lesson.id"
                          [class.font-semibold]="l.id === p.lesson.id"
                          [attr.aria-current]="l.id === p.lesson.id ? 'page' : null"
                        >
                          @if (l.kind !== 'LESSON') {
                            <!-- An exam or an assignment opens on its own page (M3.2, M3.5). -->
                            <app-icon
                              [name]="icon(l.kind)"
                              [size]="18"
                              class="flex-none"
                              [class]="l.completed ? 'text-positive' : 'text-muted'"
                            />
                          } @else {
                            <span
                              class="flex size-5 flex-none items-center justify-center rounded-full"
                              [class]="l.completed ? 'bg-positive text-white' : 'ring-1 ring-line'"
                            >
                              @if (l.completed) {
                                <app-icon name="check" [size]="12" [stroke]="2.6" />
                              }
                            </span>
                          }
                          <span class="min-w-0 flex-1"
                            ><bdi>{{ l.title }}</bdi></span
                          >
                          @if (l.percent && !l.completed) {
                            <span class="num text-tag text-muted">{{ l.percent }}%</span>
                          }
                        </a>
                      } @else {
                        <span
                          class="flex items-center gap-2 px-2.5 py-2 text-caption text-muted"
                          [attr.aria-label]="
                            l.title +
                            ' · ' +
                            ((l.canWatch ? 'learn.order.locked' : 'publicPages.locked') | transloco)
                          "
                          [title]="l.canWatch ? ('learn.order.locked' | transloco) : ''"
                        >
                          <app-icon name="lock" [size]="14" class="flex-none" />
                          <span class="min-w-0 flex-1"
                            ><bdi>{{ l.title }}</bdi></span
                          >
                        </span>
                      }
                    </li>
                  }
                </ol>
              </div>
            }
          </aside>
        </div>
      }
    </app-public-frame>
  `,
})
export class LessonPage {
  private readonly api = inject(LearnApi);
  private readonly outside = inject(Outside);
  /** In the phone app: no assistant, and nothing on subscribing (D124). */
  protected readonly native = inject(NATIVE_APP);
  protected readonly language = inject(LanguageService);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly lessonId = input.required<string>();
  /** Made once per lesson, so the form keeps what was typed while the page updates. */
  protected readonly askTarget = computed(() => ({
    kind: 'LESSON' as const,
    lessonId: this.lessonId(),
  }));

  protected readonly faqWhere = computed(() => ({ lessonId: this.lessonId() }));

  protected readonly page = signal<LearnLesson | null>(null);
  protected readonly loading = signal(true);
  protected readonly state = signal<'ok' | 'missing' | 'locked'>('ok');
  /** A fixed order (M3.4): what to finish before this lesson opens. */
  protected readonly waitsFor = signal<OrderStep | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly videoId = signal<string | null>(null);
  protected readonly opening = signal<string | null>(null);
  protected readonly finishing = signal(false);

  protected readonly currentVideo = computed(() => {
    const videos = this.page()?.videos ?? [];
    return videos.find((v) => v.id === this.videoId()) ?? videos[0] ?? null;
  });

  /** The item after this lesson in the outline that the viewer may open: a lesson or an exam. */
  protected readonly seg = itemSegment;
  protected readonly icon = itemIcon;
  protected readonly nextLabel = (kind: LessonKind) =>
    ({
      LESSON: 'learn.next',
      EXAM: 'learn.nextExam',
      ASSIGNMENT: 'learn.nextAssignment',
      LIVE: 'learn.nextLive',
    })[kind];

  protected readonly nextItem = computed(() => {
    const p = this.page();
    if (!p) return null;
    const items = p.outline.flatMap((u) => u.lessons).filter((l) => l.canWatch);
    const at = items.findIndex((l) => l.id === p.lesson.id);
    return at >= 0 ? (items[at + 1] ?? null) : null;
  });

  protected readonly currentVideos = computed(() => {
    const v = this.currentVideo();
    // A part waiting in a fixed order gets no player (the server refuses it too).
    return v && !v.orderLocked ? [v] : [];
  });

  constructor() {
    effect(() => {
      const [slug, id] = [this.slug(), this.lessonId()];
      untracked(() => void this.load(slug, id));
    });
  }

  protected async load(slug: string, id: string): Promise<void> {
    this.loading.set(true);
    this.state.set('ok');
    this.waitsFor.set(null);
    this.loadError.set(null);
    this.actionError.set(null);
    try {
      const page = await this.api.lesson(slug, id);
      this.videoId.set(null);
      this.page.set(page);
      document.title = `${page.lesson.title} · ${page.course.title}`;
    } catch (e) {
      const error = toApiError(e);
      this.page.set(null);
      if (error.code === 'LESSON_LOCKED') this.state.set('locked');
      else if (error.code === 'ORDER_LOCKED')
        this.waitsFor.set(error.details['before'] as OrderStep);
      else if (error.status === 404 || error.status === 400) this.state.set('missing');
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** What the server counted: the lesson's bar, the video's mark and the outline's tick. */
  protected onProgress(videoId: string, result: HeartbeatResult): void {
    const page = this.page();
    if (!page || page.preview) return;
    this.apply(result, videoId);
  }

  protected async openFile(mediaId: string): Promise<void> {
    this.opening.set(mediaId);
    this.actionError.set(null);
    try {
      await this.outside.open(async () => (await this.api.documentUrl(this.slug(), mediaId)).url);
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
    } finally {
      this.opening.set(null);
    }
  }

  protected async finish(): Promise<void> {
    this.finishing.set(true);
    this.actionError.set(null);
    try {
      this.apply(await this.api.complete(this.slug(), this.lessonId()));
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
    } finally {
      this.finishing.set(false);
    }
  }

  private apply(result: HeartbeatResult, videoId?: string): void {
    const before = this.page();
    // Just finished in a fixed order: what came after it may open now.
    const video = before?.videos.find((v) => v.id === videoId);
    // ...or a part was just watched, which may open the exam after it (M3.4b).
    const partDone = !!video && video.percent < 90 && result.videoPercent >= 90;
    if (before?.fixedOrder && ((!before.lesson.completed && result.lessonCompleted) || partDone)) {
      void this.refreshOutline();
    }
    this.page.update((p) => {
      if (!p) return p;
      const id = p.lesson.id;
      return {
        ...p,
        lesson: { ...p.lesson, percent: result.lessonPercent, completed: result.lessonCompleted },
        videos: p.videos.map((v) =>
          v.id === videoId ? { ...v, percent: result.videoPercent } : v,
        ),
        outline: p.outline.map((u) => ({
          ...u,
          lessons: u.lessons.map((l) =>
            l.id === id
              ? { ...l, percent: result.lessonPercent, completed: result.lessonCompleted }
              : l,
          ),
        })),
      };
    });
  }

  private async refreshOutline(): Promise<void> {
    try {
      const fresh = await this.api.lesson(this.slug(), this.lessonId());
      this.page.update((p) => {
        if (!p || p.lesson.id !== fresh.lesson.id) return p;
        const lock = new Map(fresh.videos.map((v) => [v.id, v]));
        return {
          ...p,
          outline: fresh.outline,
          // Only the locks and exams change; the playing video keeps its own object.
          videos: p.videos.map((v) => {
            const f = lock.get(v.id);
            return f && (f.orderLocked !== v.orderLocked || f.examsAfter !== v.examsAfter)
              ? { ...v, orderLocked: f.orderLocked, waitsFor: f.waitsFor, examsAfter: f.examsAfter }
              : v;
          }),
        };
      });
    } catch {
      // The outline stays as it was; a reload shows the new state.
    }
  }
}
