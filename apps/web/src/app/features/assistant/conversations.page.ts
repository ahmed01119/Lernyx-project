import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ASSISTANT_TABS, type AssistantTab, type TeamConversationPage } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AssistantApi } from './assistant.api';

/**
 * Students' conversations with the assistant (M10.4b), /w/:slug/help/assistant: latest first, with
 * those closed for a student's safety and those with a reported answer apart.
 */
@Component({
  selector: 'app-assistant-conversations-page',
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
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'help.desk.back' | transloco
        }}
      </a>
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'assistant.talks.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'assistant.talks.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        [options]="tabs()"
        [value]="tab()"
        [label]="'assistant.talks.title' | transloco"
        (valueChange)="setTab($event)"
      />
      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (page(); as p) {
          @if (!p.data.length) {
            <app-empty-state
              icon="chat"
              [title]="'assistant.talks.empty.' + tab() | transloco"
              [body]="tab() === 'ALL' ? ('assistant.talks.emptyHint' | transloco) : ''"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (c of p.data; track c.id) {
                <li>
                  <a
                    [routerLink]="[c.id]"
                    class="flex items-start gap-3 rounded-row p-3 text-fg no-underline hover:bg-row"
                  >
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex flex-wrap items-center gap-2">
                        <bdi class="text-caption font-semibold">{{ c.student.name }}</bdi>
                        @if (c.concern; as why) {
                          <span
                            class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-semibold text-accent-text"
                            >{{ 'assistant.concern.' + why | transloco }}</span
                          >
                        }
                        @if (c.reported) {
                          <span
                            class="rounded-full bg-row px-2.5 py-0.5 text-tag font-semibold text-muted"
                            >{{ 'assistant.talks.reported' | transloco }}</span
                          >
                        }
                      </span>
                      <span class="truncate text-caption"
                        ><bdi>{{ c.preview }}</bdi></span
                      >
                      <span class="truncate text-tag text-muted">
                        <bdi>{{ c.lessonTitle }}</bdi> · <bdi>{{ c.courseTitle }}</bdi>
                      </span>
                    </span>
                    <span class="flex flex-none flex-col items-end gap-1 text-tag text-muted">
                      <span>{{ ago(c.lastAt) }}</span>
                      <span class="num flex items-center gap-1"
                        ><app-icon name="chat" [size]="13" />{{ c.questions | lxNumber }}</span
                      >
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
export class AssistantConversationsPage {
  private readonly api = inject(AssistantApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly tab = signal<AssistantTab>('ALL');
  protected readonly pageNo = signal(1);
  protected readonly page = signal<TeamConversationPage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    return ASSISTANT_TABS.map((value) => ({
      value,
      label: this.transloco.translate<string>(`assistant.talks.tabs.${value}`, {}, lang),
    }));
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    const [tab, page] = [this.tab(), this.pageNo()];
    this.loadError.set(null);
    this.page.set(null);
    try {
      const got = await this.api.conversations(tab, page);
      if (tab === this.tab() && page === this.pageNo()) this.page.set(got);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected setTab(tab: AssistantTab): void {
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
