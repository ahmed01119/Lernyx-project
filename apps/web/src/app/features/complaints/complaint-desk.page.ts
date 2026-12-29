import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { type ComplaintQueuePage, HELP_STATUSES, type HelpStatus } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ComplaintRow } from './complaint-row';
import { ComplaintsApi } from './complaints.api';

/** The complaints a teacher or center received (M6.4), /w/:slug/complaints; oldest waiting first. */
@Component({
  selector: 'app-complaint-desk-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxNumberPipe,
    Button,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    ComplaintRow,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'complaints.desk.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'complaints.desk.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        [options]="tabs()"
        [value]="status()"
        [label]="'complaints.desk.title' | transloco"
        (valueChange)="open($event, 1)"
      />
      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="open(status(), pageNo())" />
        } @else if (page(); as p) {
          @for (c of p.data; track c.id) {
            <app-complaint-row [complaint]="c" side="team" [link]="['./', c.id]" />
          } @empty {
            <app-empty-state icon="flag" [title]="'complaints.desk.empty' | transloco" />
          }
          @if (pages() > 1) {
            <div class="flex items-center justify-center gap-3 p-3">
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [disabled]="pageNo() <= 1"
                (click)="open(status(), pageNo() - 1)"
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
                (click)="open(status(), pageNo() + 1)"
              >
                {{ 'help.desk.next' | transloco }}
              </button>
            </div>
          }
        } @else {
          <div class="p-2"><app-skeleton-rows [rows]="5" /></div>
        }
      </section>
    </div>
  `,
})
export class ComplaintDeskPage {
  private readonly api = inject(ComplaintsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly status = signal<HelpStatus>('NEW');
  protected readonly pageNo = signal(1);
  protected readonly page = signal<ComplaintQueuePage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    return HELP_STATUSES.map((value) => ({
      value,
      label: this.transloco.translate(`complaints.status.team.${value}`, {}, lang),
    }));
  });

  constructor() {
    void this.open('NEW', 1);
  }

  protected async open(status: HelpStatus, page: number): Promise<void> {
    this.status.set(status);
    this.pageNo.set(page);
    this.loadError.set(null);
    this.page.set(null);
    const current = () => status === this.status() && page === this.pageNo();
    try {
      const found = await this.api.queue(status, page);
      if (current()) this.page.set(found);
    } catch (e) {
      if (current()) this.loadError.set(toApiError(e).messageKey);
    }
  }
}
