import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HelpRequestSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { MyHelpApi } from './help.api';
import { HelpStatusTag } from './help-thread';

/** The student's help requests with every teacher (M4.3), /learn/help. */
@Component({
  selector: 'app-my-help-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    HelpStatusTag,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'help.my.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'help.my.subtitle' | transloco }}</p>
        </div>
        <a
          routerLink="/learn/complaints"
          class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
        >
          <app-icon name="flag" [size]="16" />{{ 'complaints.title' | transloco }}
        </a>
      </div>
      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (items(); as list) {
          @if (!list.length) {
            <app-empty-state
              icon="chat"
              [title]="'help.my.empty' | transloco"
              [body]="'help.my.emptyHint' | transloco"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (r of list; track r.id) {
                <li>
                  <a
                    [routerLink]="['/learn/help', r.id]"
                    class="flex items-start gap-3 rounded-row p-3 text-fg no-underline hover:bg-row"
                  >
                    <span
                      class="flex size-9 flex-none items-center justify-center rounded-full bg-row text-muted"
                    >
                      <app-icon [name]="r.about.kind === 'LESSON' ? 'film' : 'exam'" [size]="16" />
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex flex-wrap items-center gap-2">
                        <bdi class="truncate text-caption font-semibold">{{ r.about.title }}</bdi>
                        <app-help-status [status]="r.status" side="student" />
                      </span>
                      <span class="truncate text-tag text-muted"
                        ><bdi>{{ r.preview }}</bdi></span
                      >
                      <span class="text-tag text-muted">
                        <bdi>{{ r.workspace.name }}</bdi> ·
                        <time class="num" [attr.datetime]="r.lastAt">{{ r.lastAt | lxDate }}</time>
                      </span>
                    </span>
                  </a>
                </li>
              }
            </ul>
          }
        } @else {
          <div class="p-2"><app-skeleton-rows [rows]="4" /></div>
        }
      </section>
    </div>
  `,
})
export class MyHelpPage {
  private readonly api = inject(MyHelpApi);
  protected readonly items = signal<HelpRequestSummary[] | null>(null);
  protected readonly loadError = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.items.set(null);
    try {
      this.items.set(await this.api.mine());
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }
}
