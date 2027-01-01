import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SAFETY_TABS, type SafetyCasePage, type SafetyTab } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { Button } from '../../shared/ui/button';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { SafetyApi } from './safety.api';

/**
 * Conversations with the assistant closed for a student's safety (D123), /admin/safety: the one
 * waiting longest first. What the student wrote shows only once a case is opened, which is logged.
 */
@Component({
  selector: 'app-safety-cases-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxNumberPipe,
    Button,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'safety.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'safety.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        [options]="tabs()"
        [value]="tab()"
        [label]="'safety.title' | transloco"
        (valueChange)="setTab($event)"
      />
      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (page(); as p) {
          @if (!p.data.length) {
            <app-empty-state icon="shield" [title]="'safety.empty.' + tab() | transloco" />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (c of p.data; track c.id) {
                <li>
                  <a
                    [routerLink]="['./', c.id]"
                    class="flex items-start gap-3 rounded-row p-3 text-fg no-underline hover:bg-row"
                  >
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex flex-wrap items-center gap-2">
                        <bdi class="text-caption font-semibold">{{ c.student.name }}</bdi>
                        <span
                          class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-semibold text-accent-text"
                          >{{ 'assistant.concern.' + c.concern | transloco }}</span
                        >
                        <span class="rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">{{
                          (c.held ? 'safety.held' : 'safety.shown') | transloco
                        }}</span>
                      </span>
                      <span class="truncate text-tag text-muted"
                        ><bdi>{{ c.workspace.name }}</bdi></span
                      >
                    </span>
                    <span class="flex-none text-tag text-muted">{{ ago(c.lastAt) }}</span>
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
export class SafetyCasesPage {
  private readonly api = inject(SafetyApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly tab = signal<SafetyTab>('NEW');
  protected readonly pageNo = signal(1);
  protected readonly page = signal<SafetyCasePage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    return SAFETY_TABS.map((value) => ({
      value,
      label: this.transloco.translate<string>(`safety.tabs.${value}`, {}, lang),
    }));
  });

  constructor() {
    void this.load();
    void this.api.refreshWaiting();
  }

  protected async load(): Promise<void> {
    const [tab, page] = [this.tab(), this.pageNo()];
    this.loadError.set(null);
    this.page.set(null);
    try {
      const got = await this.api.list(tab, page);
      if (tab === this.tab() && page === this.pageNo()) this.page.set(got);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected setTab(tab: SafetyTab): void {
    this.tab.set(tab);
    this.go(1);
  }

  protected go(page: number): void {
    this.pageNo.set(page);
    void this.load();
  }

  protected ago(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }
}
