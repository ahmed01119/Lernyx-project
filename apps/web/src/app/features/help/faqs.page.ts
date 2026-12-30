import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  type Faq,
  FAQ_LIMITS,
  type FaqAi,
  type FaqPage,
  type FaqPlace,
  type FaqRequests,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FaqsApi } from './help.api';

type Tab = 'PUBLISHED' | 'DRAFT';

/**
 * The team's common questions (M10.1, D119), /w/:slug/help/faqs: written here, or drafted by AI
 * from answered help requests once the owner turns that on. Students see what is published only.
 */
@Component({
  selector: 'app-faqs-page',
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
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <a
        [routerLink]="helpLink()"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'help.desk.back' | transloco
        }}
      </a>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'faqs.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'faqs.subtitle' | transloco }}</p>
        </div>
        @if (!editing()) {
          <button appButton type="button" variant="accent" size="sm" (click)="start(null)">
            <app-icon name="plus" [size]="16" />{{ 'faqs.add' | transloco }}
          </button>
        }
      </div>

      @if (editing(); as e) {
        <section
          #editor
          class="flex scroll-mt-6 flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6"
        >
          <h2 class="m-0 text-body font-semibold">
            {{ (e.faq ? 'faqs.edit' : 'faqs.add') | transloco }}
          </h2>
          @if (e.faq?.gap; as gap) {
            <app-alert tone="info">{{ 'faqs.gap.' + gap | transloco }}</app-alert>
          }
          <div class="grid gap-3 sm:grid-cols-2">
            @if (e.faq; as f) {
              <div class="flex min-w-0 flex-col gap-1.5">
                <span class="text-caption font-medium">{{ 'faqs.course' | transloco }}</span>
                <span class="truncate py-2 text-caption"
                  ><bdi>{{ f.course.title }}</bdi></span
                >
              </div>
            } @else {
              <label class="flex min-w-0 flex-col gap-1.5">
                <span class="text-caption font-medium">{{ 'faqs.course' | transloco }}</span>
                <select class="lx-input" (change)="pickCourse($any($event.target).value)">
                  <option value="" [selected]="!courseId()">
                    {{ 'faqs.pickCourse' | transloco }}
                  </option>
                  @for (c of courses(); track c.id) {
                    <option [value]="c.id" [selected]="c.id === courseId()">{{ c.title }}</option>
                  }
                </select>
              </label>
            }
            <label class="flex min-w-0 flex-col gap-1.5">
              <span class="text-caption font-medium">{{ 'faqs.place' | transloco }}</span>
              <select
                class="lx-input"
                [disabled]="!courseId()"
                (change)="itemId.set($any($event.target).value)"
              >
                <option value="" [selected]="!itemId()">
                  {{ 'faqs.wholeCourse' | transloco }}
                </option>
                @for (p of places(); track p.id) {
                  <option [value]="p.id" [selected]="p.id === itemId()">{{ p.title }}</option>
                }
              </select>
            </label>
          </div>
          @if (onExam()) {
            <p class="m-0 text-tag text-muted">{{ 'faqs.examHint' | transloco }}</p>
          }
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'faqs.question' | transloco }}</span>
            <input
              class="lx-input"
              [maxLength]="limits.question"
              [placeholder]="'faqs.questionPlaceholder' | transloco"
              [value]="question()"
              (input)="question.set($any($event.target).value)"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'faqs.answer' | transloco }}</span>
            <textarea
              class="lx-input min-h-[120px]"
              rows="5"
              [maxLength]="limits.answer"
              [placeholder]="'faqs.answerPlaceholder' | transloco"
              [value]="answer()"
              (input)="answer.set($any($event.target).value)"
            ></textarea>
          </label>
          @if (error(); as err) {
            <app-alert>{{ err | transloco: { limit: limits.perWorkspace } }}</app-alert>
          }
          <div class="flex flex-wrap items-center gap-2">
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [disabled]="!canPublish()"
              [loading]="busy() === 'publish'"
              (click)="save(true)"
            >
              {{
                (e.faq?.status === 'PUBLISHED' ? 'faqs.saveChanges' : 'faqs.publish') | transloco
              }}
            </button>
            @if (e.faq?.status !== 'PUBLISHED') {
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                [disabled]="!canSave()"
                [loading]="busy() === 'draft'"
                (click)="save(false)"
              >
                {{ 'faqs.saveDraft' | transloco }}
              </button>
            }
            <button appButton type="button" variant="ghost" size="sm" (click)="close()">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </section>
      }

      <div class="flex flex-wrap items-center justify-between gap-3">
        <app-segmented
          class="w-full sm:w-72"
          [label]="'faqs.title' | transloco"
          [options]="tabs()"
          [value]="tab()"
          (valueChange)="setTab($event)"
        />
        @if (courses().length > 1) {
          <select
            class="lx-input h-10 w-full sm:w-auto sm:max-w-[260px]"
            [attr.aria-label]="'faqs.course' | transloco"
            (change)="setFilter($any($event.target).value)"
          >
            <option value="">{{ 'help.desk.allCourses' | transloco }}</option>
            @for (c of courses(); track c.id) {
              <option [value]="c.id">{{ c.title }}</option>
            }
          </select>
        }
      </div>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (page(); as p) {
        @if (!p.data.length) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="chat"
              [title]="'faqs.empty.' + tab() | transloco"
              [body]="tab() === 'PUBLISHED' ? ('faqs.emptyHint' | transloco) : ''"
            />
          </section>
        } @else {
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            @for (f of p.data; track f.id) {
              <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                <div class="flex flex-col gap-1">
                  <span class="flex flex-wrap items-center gap-2 text-tag text-muted">
                    <span class="min-w-0 break-words"
                      ><bdi>{{ f.course.title }}</bdi>
                      @if (f.item; as item) {
                        · <bdi>{{ item.title }}</bdi>
                      }
                    </span>
                    @if (f.byAi) {
                      <span class="rounded-full bg-row px-2.5 py-0.5 font-medium">{{
                        'faqs.byAi' | transloco
                      }}</span>
                    }
                  </span>
                  <h2 class="m-0 text-body font-semibold break-words">
                    <bdi>{{ f.question }}</bdi>
                  </h2>
                </div>
                @if (f.answer) {
                  <p class="m-0 text-caption break-words whitespace-pre-line">
                    <bdi>{{ f.answer }}</bdi>
                  </p>
                } @else {
                  <p
                    class="m-0 rounded-row bg-accent-soft px-3 py-2.5 text-caption text-accent-text"
                  >
                    {{ (f.gap ? 'faqs.gap.' + f.gap : 'faqs.noAnswer') | transloco }}
                  </p>
                }

                @if (f.requests) {
                  <div class="flex flex-col gap-2">
                    <button
                      type="button"
                      class="num flex items-center gap-1 self-start border-0 bg-transparent p-0 text-tag font-medium text-muted hover:text-fg"
                      [attr.aria-expanded]="behind()?.id === f.id"
                      (click)="showRequests(f)"
                    >
                      {{ 'faqs.from' | transloco }} {{ f.requests | lxCount: 'faqs.requests' }}
                      <app-icon
                        [name]="behind()?.id === f.id ? 'chevron-up' : 'chevron-down'"
                        [size]="14"
                      />
                    </button>
                    @if (behind(); as b) {
                      @if (b.id === f.id) {
                        <ul class="m-0 flex list-none flex-col gap-1 p-0">
                          @for (r of b.requests; track r.id) {
                            <li>
                              <a
                                [routerLink]="[helpLink(), r.id]"
                                class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2 text-fg no-underline hover:brightness-95"
                              >
                                <span class="truncate text-caption"
                                  ><bdi>{{ r.preview }}</bdi></span
                                >
                                <span class="truncate text-tag text-muted"
                                  ><bdi>{{ r.student?.name }}</bdi> ·
                                  <bdi>{{ r.about.title }}</bdi></span
                                >
                              </a>
                            </li>
                          }
                        </ul>
                      }
                    }
                  </div>
                }

                @if (rowError()?.id === f.id) {
                  <app-alert>{{ rowError()!.key | transloco }}</app-alert>
                }
                <div class="flex flex-wrap items-center gap-1 border-t border-line pt-3">
                  @if (removing() === f.id) {
                    <span class="text-tag text-accent-text">{{
                      (f.byAi ? 'faqs.dismissConfirm' : 'faqs.deleteConfirm') | transloco
                    }}</span>
                    <button
                      appButton
                      type="button"
                      variant="accent"
                      size="sm"
                      [loading]="busy() === f.id"
                      (click)="remove(f)"
                    >
                      {{ (f.byAi ? 'faqs.dismiss' : 'faqs.delete') | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="removing.set(null)"
                    >
                      {{ 'common.cancel' | transloco }}
                    </button>
                  } @else {
                    @if (f.status === 'DRAFT' && f.answer) {
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="busy() === f.id"
                        (click)="setPublished(f, true)"
                      >
                        {{ 'faqs.publish' | transloco }}
                      </button>
                    }
                    <button appButton type="button" variant="ghost" size="sm" (click)="start(f)">
                      <app-icon name="pencil" [size]="14" />{{ 'faqs.editShort' | transloco }}
                    </button>
                    @if (f.status === 'PUBLISHED') {
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [loading]="busy() === f.id"
                        (click)="setPublished(f, false)"
                      >
                        <app-icon name="eye-off" [size]="14" />{{ 'faqs.unpublish' | transloco }}
                      </button>
                    }
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="removing.set(f.id)"
                    >
                      <app-icon [name]="f.byAi ? 'close' : 'trash'" [size]="14" />{{
                        (f.byAi ? 'faqs.dismiss' : 'faqs.delete') | transloco
                      }}
                    </button>
                  }
                </div>
              </li>
            }
          </ul>
          @if (p.total > p.pageSize) {
            <nav class="flex items-center justify-center gap-3 text-caption">
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [disabled]="p.page === 1"
                (click)="go(p.page - 1)"
              >
                {{ 'help.desk.previous' | transloco }}
              </button>
              <span class="num text-muted">{{ p.page | lxNumber }}</span>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [disabled]="p.page * p.pageSize >= p.total"
                (click)="go(p.page + 1)"
              >
                {{ 'help.desk.next' | transloco }}
              </button>
            </nav>
          }
        }
      } @else {
        <section class="rounded-card bg-card p-4 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }

      <!-- Drafting with AI: the owner's choice, off until then (D119). -->
      @if (ai(); as a) {
        @if (a.available) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="m-0 text-body font-semibold">{{ 'faqs.ai.title' | transloco }}</h2>
              <span
                class="rounded-full px-2.5 py-0.5 text-tag font-semibold"
                [class]="a.enabled ? 'bg-positive-soft text-positive' : 'bg-row text-muted'"
                >{{ (a.enabled ? 'faqs.ai.on' : 'faqs.ai.off') | transloco }}</span
              >
            </div>
            <p class="m-0 text-caption">{{ 'faqs.ai.body' | transloco }}</p>
            <p class="m-0 text-tag text-muted">{{ 'faqs.ai.privacy' | transloco }}</p>
            @if (a.enabled) {
              @if (a.last; as last) {
                <p class="num m-0 text-tag text-muted">
                  {{
                    'faqs.ai.last.' + last.state
                      | transloco
                        : {
                            date: (last.at | lxDate),
                            requests: (last.requests | lxNumber),
                            drafts: (last.drafts | lxNumber),
                          }
                  }}
                </p>
              }
              @if (a.last?.state !== 'RUNNING') {
                <p class="num m-0 text-tag text-muted">
                  {{
                    'faqs.ai.waiting'
                      | transloco
                        : {
                            n: (a.waiting | lxNumber),
                            min: (limits.requestsToDraft | lxNumber),
                          }
                  }}
                </p>
              }
            }
            @if (aiError(); as e) {
              <app-alert>{{ e | transloco }}</app-alert>
            }
            @if (isOwner()) {
              <button
                appButton
                type="button"
                class="self-start"
                size="sm"
                [variant]="a.enabled ? 'outline' : 'ink'"
                [loading]="busy() === 'ai'"
                (click)="setAi(!a.enabled)"
              >
                {{ (a.enabled ? 'faqs.ai.turnOff' : 'faqs.ai.turnOn') | transloco }}
              </button>
            } @else {
              <p class="m-0 text-tag text-muted">{{ 'faqs.ai.ownerOnly' | transloco }}</p>
            }
          </section>
        }
      }
    </div>
  `,
})
export class FaqsPage {
  private readonly api = inject(FaqsApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly editorBox = viewChild<ElementRef<HTMLElement>>('editor');

  protected readonly limits = FAQ_LIMITS;
  /** The bell opens the drafts (`?status=DRAFT`). */
  protected readonly tab = signal<Tab>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('status') === 'DRAFT' ? 'DRAFT' : 'PUBLISHED',
  );
  private readonly pageNo = signal(1);
  private readonly filter = signal('');
  protected readonly page = signal<FaqPage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly courses = signal<{ id: string; title: string }[]>([]);
  protected readonly ai = signal<FaqAi | null>(null);
  protected readonly aiError = signal<string | null>(null);

  /** The open editor; `faq` is null for a new question. */
  protected readonly editing = signal<{ faq: Faq | null } | null>(null);
  protected readonly courseId = signal('');
  protected readonly itemId = signal('');
  protected readonly places = signal<FaqPlace[]>([]);
  protected readonly question = signal('');
  protected readonly answer = signal('');
  protected readonly error = signal<string | null>(null);

  protected readonly behind = signal<{ id: string; requests: FaqRequests } | null>(null);
  protected readonly removing = signal<string | null>(null);
  protected readonly rowError = signal<{ id: string; key: string } | null>(null);
  /** 'publish', 'draft', 'ai', or the id of the question being changed. */
  protected readonly busy = signal<string | null>(null);

  protected readonly helpLink = computed(
    () => `/w/${this.workspace.access()?.workspace.slug ?? ''}/help`,
  );
  protected readonly isOwner = computed(() => this.workspace.can('ownership.transfer'));
  protected readonly canSave = computed(
    () => !!this.courseId() && !!this.question().trim() && !this.busy(),
  );
  protected readonly canPublish = computed(() => this.canSave() && !!this.answer().trim());
  protected readonly onExam = computed(() => {
    const place = this.places().find((p) => p.id === this.itemId());
    return !!place && place.kind !== 'LESSON';
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    const counts = this.page()?.counts;
    return (['PUBLISHED', 'DRAFT'] as const).map((value) => {
      const words = this.transloco.translate<string>(`faqs.tabs.${value}`, {}, lang);
      const n = counts?.[value];
      return { value, label: n ? `${words} (${this.language.formatNumber(n)})` : words };
    });
  });

  constructor() {
    void this.load();
    void this.loadAround();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    const [tab, no, course] = [this.tab(), this.pageNo(), this.filter()];
    try {
      const page = await this.api.list(tab, no, course || undefined);
      if (tab !== this.tab() || no !== this.pageNo() || course !== this.filter()) return;
      // The last one of a page went away.
      if (!page.data.length && no > 1) {
        this.go(no - 1);
        return;
      }
      this.page.set(page);
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  private async loadAround(): Promise<void> {
    const [courses, ai] = await Promise.allSettled([this.api.courses(), this.api.ai()]);
    if (courses.status === 'fulfilled') this.courses.set(courses.value);
    if (ai.status === 'fulfilled') this.ai.set(ai.value);
  }

  protected setTab(tab: Tab): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    this.go(1);
  }

  protected setFilter(courseId: string): void {
    this.filter.set(courseId);
    this.go(1);
  }

  protected go(page: number): void {
    this.pageNo.set(page);
    this.behind.set(null);
    this.removing.set(null);
    this.rowError.set(null);
    void this.load();
  }

  protected start(faq: Faq | null): void {
    this.editing.set({ faq });
    this.error.set(null);
    this.question.set(faq?.question ?? '');
    this.answer.set(faq?.answer ?? '');
    const only = this.courses().length === 1 ? this.courses()[0].id : '';
    this.pickCourse(faq?.course.id ?? (this.filter() || only));
    // An assignment's own question keeps its place, though new ones are not put there.
    if (faq?.item) {
      this.places.set([faq.item]);
      this.itemId.set(faq.item.id);
    }
    setTimeout(() =>
      this.editorBox()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  protected close(): void {
    this.editing.set(null);
  }

  protected pickCourse(id: string): void {
    this.courseId.set(id);
    this.itemId.set('');
    this.places.set([]);
    if (id) void this.loadPlaces(id);
  }

  private async loadPlaces(id: string): Promise<void> {
    try {
      const places = await this.api.places(id);
      if (id !== this.courseId()) return;
      this.places.update((kept) => [
        ...kept.filter((k) => !places.some((p) => p.id === k.id)),
        ...places,
      ]);
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    }
  }

  protected async save(publish: boolean): Promise<void> {
    if (!(publish ? this.canPublish() : this.canSave())) return;
    const faq = this.editing()?.faq;
    const input = {
      itemId: this.itemId() || null,
      question: this.question().trim(),
      answer: this.answer().trim(),
      publish,
    };
    this.busy.set(publish ? 'publish' : 'draft');
    this.error.set(null);
    try {
      if (faq) await this.api.update(faq.id, { version: faq.version, ...input });
      else await this.api.create({ courseId: this.courseId(), ...input });
      this.close();
      this.tab.set(publish ? 'PUBLISHED' : 'DRAFT');
      this.go(1);
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async setPublished(f: Faq, publish: boolean): Promise<void> {
    await this.change(f, () =>
      this.api.update(f.id, {
        version: f.version,
        itemId: f.item?.id ?? null,
        question: f.question,
        answer: f.answer,
        publish,
      }),
    );
  }

  protected async remove(f: Faq): Promise<void> {
    await this.change(f, () => this.api.remove(f.id));
    this.removing.set(null);
  }

  private async change(f: Faq, act: () => Promise<unknown>): Promise<void> {
    this.busy.set(f.id);
    this.rowError.set(null);
    try {
      await act();
      // Open in the editor: its version is no longer right.
      if (this.editing()?.faq?.id === f.id) this.close();
      await this.load();
    } catch (err) {
      this.rowError.set({ id: f.id, key: toApiError(err).messageKey });
    } finally {
      this.busy.set(null);
    }
  }

  protected async showRequests(f: Faq): Promise<void> {
    if (this.behind()?.id === f.id) {
      this.behind.set(null);
      return;
    }
    this.rowError.set(null);
    try {
      this.behind.set({ id: f.id, requests: await this.api.requests(f.id) });
    } catch (err) {
      this.rowError.set({ id: f.id, key: toApiError(err).messageKey });
    }
  }

  protected async setAi(enabled: boolean): Promise<void> {
    this.busy.set('ai');
    this.aiError.set(null);
    try {
      this.ai.set(await this.api.setAi(enabled));
    } catch (err) {
      this.aiError.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
