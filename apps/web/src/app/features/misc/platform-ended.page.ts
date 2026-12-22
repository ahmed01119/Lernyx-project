import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { PlatformContext } from '../../core/platform/platform-context';
import { PageMeta } from '../public/page-meta';
import { Logo, TopTools } from '../../layout/top-tools';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';

/**
 * Every page of a teacher's platform that was stopped or is no longer in the plan (D86 decision 7).
 * Search engines are told it is gone; students are told their account still works on Lernyx,
 * whether they had it before or signed up here.
 */
@Component({
  selector: 'app-platform-ended-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Logo, TopTools, Button, Icon],
  template: `
    @if (platform.ended(); as e) {
      <div class="flex min-h-dvh flex-col">
        <header dir="rtl" class="flex h-16 items-center justify-between gap-4 px-5 sm:px-8">
          <app-logo [height]="22" />
          <app-top-tools />
        </header>
        <main class="flex flex-1 items-center justify-center p-5">
          <section
            class="flex w-full max-w-[480px] flex-col gap-5 rounded-card bg-card p-6 shadow-card sm:p-8"
          >
            <span
              class="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-text"
            >
              <app-icon name="globe" />
            </span>
            <div class="flex flex-col gap-2">
              <h1 class="m-0 text-title font-semibold">
                {{ 'platformSite.ended.title' | transloco: { name: e.name } }}
              </h1>
              <p class="m-0 text-body text-muted">{{ 'platformSite.ended.body' | transloco }}</p>
            </div>
            <ul class="m-0 flex list-none flex-col gap-3 p-0">
              <li class="flex flex-col gap-0.5 rounded-row bg-row p-4">
                <span class="text-caption font-semibold">{{
                  'platformSite.ended.lernyxTitle' | transloco
                }}</span>
                <span class="text-caption text-muted">{{
                  'platformSite.ended.lernyxBody' | transloco
                }}</span>
              </li>
              <li class="flex flex-col gap-0.5 rounded-row bg-row p-4">
                <span class="text-caption font-semibold">{{
                  'platformSite.ended.newTitle' | transloco: { name: e.name }
                }}</span>
                <span class="text-caption text-muted">{{
                  'platformSite.ended.newBody' | transloco
                }}</span>
              </li>
            </ul>
            <a appButton variant="accent" [href]="e.mainUrl + '/auth/login'" class="self-start">
              {{ 'platformSite.ended.go' | transloco }}
            </a>
          </section>
        </main>
      </div>
    }
  `,
})
export class PlatformEndedPage {
  protected readonly platform = inject(PlatformContext);

  constructor() {
    const ended = this.platform.ended();
    if (ended) {
      inject(PageMeta).notFound(ended.name);
    }
  }
}
