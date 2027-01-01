import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HELP_QUEUE_TABS, type HelpQueuePage, type HelpQueueTab } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { AssistantApi } from '../assistant/assistant.api';
import { HelpDeskApi } from './help.api';
import { HelpStatusTag } from './help-thread';

/**
 * The team's help requests (M4.3), /w/:slug/help: new ones (oldest first, so nobody waits long),
 * those waiting for the student, and closed ones; filtered by course.
 */
@Component({
  selector: 'app-help-desk-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxNumberPipe,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    HelpStatusTag,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'help.desk.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'help.desk.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (canManage()) {
            <a
              routerLink="faqs"
              class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
            >
              <app-icon name="chat" [size]="16" />{{ 'faqs.title' | transloco }}
            </a>
          }
          @if (assistant()) {
            <a
              routerLink="assistant"
              class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
            >
              <app-icon name="bolt" [size]="16" />{{ 'assistant.talks.link' | transloco }}
            </a>
          }
          <a
            routerLink="replies"
            class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
          >
            <app-icon name="bolt" [size]="16" />{{ 'help.saved.title' | transloco }}
          </a>
          @if (courses().length > 1) {
            <select
              class="lx-input h-10 w-auto min-w-[200px]"
              [attr.aria-label]="'help.desk.course' | transloco"
              [value]="courseId()"
              (change)="setCourse($any($event.target).value)"
            >
              <option value="">{{ 'help.desk.allCourses' | transloco }}</option>
              @for (c of courses(); track c.id) {
                <option [value]="c.id">{{ c.title }}</option>
              }
            </select>
          }
        </div>
      </div>

      <app-segmented
        [options]="tabs()"
        [value]="status()"
        [label]="'help.desk.title' | transloco"
        (valueChange)="setStatus($event)"
      />

      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (page(); as p) {
          @if (!p.data.length) {
            <app-empty-state
              icon="chat"
              [title]="'help.desk.empty.' + status() | transloco"
              [body]="status() === 'NEW' ? ('help.desk.allDone' | transloco) : ''"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (r of p.data; track r.id) {
                <li>
                  <a
                    [routerLink]="[r.id]"
                    class="flex items-start gap-3 rounded-row p-3 text-fg no-underline hover:bg-row"
                  >
                    <span
                      aria-hidden="true"
                      class="flex size-9 flex-none items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
                      >{{ r.student?.name?.charAt(0) }}</span
                    >
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex flex-wrap items-center gap-2">
                        <bdi class="text-caption font-semibold">{{ r.student?.name }}</bdi>
                        <app-help-status [status]="r.status" side="team" />
                        @if (r.escalated && r.status !== 'CLOSED') {
                          <span
                            class="rounded-full bg-row px-2.5 py-0.5 text-tag font-semibold text-muted"
                            >{{ 'help.desk.escalated' | transloco }}</span
                          >
                        }
                      </span>
                      <span class="truncate text-caption"
                        ><bdi>{{ r.preview }}</bdi></span
                      >
                      <span class="truncate text-tag text-muted">
                        {{ 'help.about.' + r.about.kind | transloco }} ·
                        <bdi>{{ r.about.title }}</bdi> · <bdi>{{ r.about.courseTitle }}</bdi>
                      </span>
                      @if (r.status !== 'CLOSED') {
                        <span class="flex items-center gap-1 text-tag text-muted">
                          <app-icon name="user" [size]="12" />
                          @if (r.assignee; as who) {
                            {{ 'help.desk.with' | transloco }} <bdi>{{ who.name }}</bdi>
                          } @else {
                            {{ 'help.desk.free' | transloco }}
                          }
                        </span>
                      }
                    </span>
                    <span class="flex flex-none flex-col items-end gap-1 text-tag text-muted">
                      <span>{{ ago(r.lastAt) }}</span>
                      @if (r.messages > 1) {
                        <span class="num flex items-center gap-1"
                          ><app-icon name="chat" [size]="13" />{{ r.messages | lxNumber }}</span
                        >
                      }
                    </span>
                  </a>
                </li>
              }
            </ul>
            @if (pages() > 1) {
              <div class="flex items-center justify-center gap-3 p-3">
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [disabled]="pageNo() <= 1"
                  (click)="go(pageNo() - 1)"
                >
                  {{ 'help.desk.previous' | transloco }}
                </button>
                <span class="num text-caption text-muted"
                  >{{ pageNo() | lxNumber }} / {{ pages() | lxNumber }}</span
                >
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [disabled]="pageNo() >= pages()"
                  (click)="go(pageNo() + 1)"
                >
                  {{ 'help.desk.next' | transloco }}
                </button>
              </div>
            }
          }
        } @else {
          <div class="p-2"><app-skeleton-rows [rows]="5" /></div>
        }
      </section>
    </div>
  `,
})
export class HelpDeskPage {
  private readonly api = inject(HelpDeskApi);
  protected readonly workspace = inject(WorkspaceContext);
  protected readonly canManage = computed(() => this.workspace.can('support.ticket.assign'));
  /** Conversations with the student's assistant (M10.4b): offered, or some are kept. */
  protected readonly assistant = signal(false);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Opens on the member's own requests when the home links there (`?tab=MINE`). */
  protected readonly status = signal<HelpQueueTab>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('tab') === 'MINE' ? 'MINE' : 'NEW',
  );
  protected readonly courseId = signal('');
  protected readonly pageNo = signal(1);
  protected readonly page = signal<HelpQueuePage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly courses = signal<{ id: string; title: string }[]>([]);
  /** The last count of requests the member holds, kept while a page loads. */
  private readonly mine = signal(0);

  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    const counts: Partial<Record<HelpQueueTab, number>> = {
      NEW: this.api.waiting() ?? 0,
      MINE: this.page()?.mine ?? this.mine(),
    };
    const label = (tab: HelpQueueTab) => {
      const words = this.transloco.translate(`help.desk.tabs.${tab}`, {}, lang);
      const n = counts[tab];
      return n ? `${words} (${this.language.formatNumber(n)})` : words;
    };
    return HELP_QUEUE_TABS.map((value) => ({
      value,
      label: label(value),
    }));
  });

  constructor() {
    void this.load();
    if (this.workspace.can('support.ticket.reply')) {
      void inject(AssistantApi)
        .conversations('ALL', 1)
        .then((p) => this.assistant.set(p.available || p.total > 0))
        .catch(() => undefined);
    }
    void this.api
      .courses()
      .then((c) => this.courses.set(c))
      .catch(() => undefined);
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.page.set(null);
    try {
      const page = await this.api.queue(this.status(), this.pageNo(), this.courseId() || undefined);
      this.mine.set(page.mine);
      this.page.set(page);
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  protected setStatus(status: HelpQueueTab): void {
    this.status.set(status);
    this.pageNo.set(1);
    void this.load();
  }

  protected setCourse(id: string): void {
    this.courseId.set(id);
    this.pageNo.set(1);
    void this.load();
  }

  protected go(page: number): void {
    this.pageNo.set(page);
    void this.load();
  }

  protected ago(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }
}
