import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  FOLLOWUP_TABS,
  type FollowupDetail,
  type FollowupPage as Page,
  type FollowupTab,
  STUDENT_ALERT_RULES,
  type StudentAlertRule,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FollowupCard } from './followup-card';
import { FollowupApi } from './followup.api';

/**
 * Students to follow up (M4.4a), /w/:slug/followup: those the alert rules found this morning and
 * those whose next call is due, calls due first. Filtered by rule and course; "Mine" holds the
 * students the member follows.
 */
@Component({
  selector: 'app-followup-page',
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
    FollowupCard,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'followup.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'followup.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (canSetRules()) {
            <a
              routerLink="rules"
              class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
            >
              <app-icon name="shield" [size]="16" />{{ 'followup.rules.title' | transloco }}
            </a>
          }
          <select
            class="lx-input h-10 w-auto min-w-[170px]"
            [attr.aria-label]="'followup.ruleFilter' | transloco"
            [value]="rule()"
            (change)="setRule($any($event.target).value)"
          >
            <option value="">{{ 'followup.allRules' | transloco }}</option>
            @for (r of rules; track r) {
              <option [value]="r">{{ 'followup.rule.' + r | transloco }}</option>
            }
          </select>
          @if (courses().length > 1) {
            <select
              class="lx-input h-10 w-auto min-w-[190px]"
              [attr.aria-label]="'followup.courseFilter' | transloco"
              [value]="courseId()"
              (change)="setCourse($any($event.target).value)"
            >
              <option value="">{{ 'followup.allCourses' | transloco }}</option>
              @for (c of courses(); track c.id) {
                <option [value]="c.id">{{ c.title }}</option>
              }
            </select>
          }
        </div>
      </div>

      <app-segmented
        [options]="tabs()"
        [value]="tab()"
        [label]="'followup.title' | transloco"
        (valueChange)="setTab($event)"
      />

      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (page(); as p) {
          @if (!p.data.length) {
            <app-empty-state
              icon="check"
              [title]="'followup.empty.' + tab() | transloco"
              [body]="'followup.emptyBody' | transloco"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col gap-1 p-0">
              @for (s of p.data; track s.student.id) {
                <li>
                  <app-followup-card
                    [student]="s"
                    [canManage]="canManage()"
                    [isOwner]="isOwner()"
                    [me]="me()"
                    (changed)="changed($event)"
                  />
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
export class FollowupPage {
  private readonly api = inject(FollowupApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly auth = inject(AuthService);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly rules = STUDENT_ALERT_RULES;
  /** Opens on the member's own students when the home links there (`?tab=MINE`). */
  protected readonly tab = signal<FollowupTab>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('tab') === 'MINE' ? 'MINE' : 'ALL',
  );
  protected readonly rule = signal<StudentAlertRule | ''>('');
  protected readonly courseId = signal('');
  protected readonly pageNo = signal(1);
  protected readonly page = signal<Page | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly courses = signal<{ id: string; title: string }[]>([]);
  /** The last counts, kept while a page loads. */
  private readonly counts = signal<Record<FollowupTab, number> | null>(null);

  protected readonly me = computed(() => this.auth.user()?.id ?? '');
  protected readonly isOwner = computed(() => !!this.workspace.access()?.workspace.isOwner);
  protected readonly canManage = computed(() => this.workspace.can('learning.followup.manage'));
  protected readonly canSetRules = computed(() => this.workspace.can('learning.alert.manage'));
  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    const counts = this.counts();
    return FOLLOWUP_TABS.map((value) => {
      const words = this.transloco.translate(`followup.tabs.${value}`, {}, lang);
      const n = counts?.[value];
      return { value, label: n ? `${words} (${this.language.formatNumber(n)})` : words };
    });
  });

  constructor() {
    void this.load();
    void this.api
      .courses()
      .then((c) => this.courses.set(c))
      .catch(() => undefined);
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.page.set(null);
    try {
      const page = await this.api.list({
        tab: this.tab(),
        rule: this.rule() || undefined,
        courseId: this.courseId() || undefined,
        page: this.pageNo(),
      });
      this.counts.set(page.counts);
      this.page.set(page);
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  /**
   * A student changed in their card. The row keeps its place until the list is loaded again, so
   * nothing jumps under the member's hand; the counts follow at once.
   */
  protected changed(d: FollowupDetail): void {
    const p = this.page();
    if (!p) return;
    this.page.set({
      ...p,
      data: p.data.map((s) => (s.student.id === d.student.id ? d : s)),
    });
    void this.api
      .list({ tab: this.tab(), page: 1 })
      .then((fresh) => this.counts.set(fresh.counts))
      .catch(() => undefined);
  }

  protected setTab(tab: FollowupTab): void {
    this.tab.set(tab);
    this.pageNo.set(1);
    void this.load();
  }

  protected setRule(rule: StudentAlertRule | ''): void {
    this.rule.set(rule);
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
}
