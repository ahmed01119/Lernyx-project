import { Dir } from '@angular/cdk/bidi';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from './core/i18n/language.service';
import { PageRecovery } from './core/navigation/page-recovery';

/**
 * Root. The `dir` wrapper keeps CDK and @angular/aria in step with the language switch (arrow keys,
 * overlays), since they do not watch the <html dir> attribute.
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Dir, TranslocoPipe],
  template: `
    <div [dir]="language.dir()" class="contents">
      <router-outlet />
      @if (recovery.stuck() !== null) {
        <div
          role="alert"
          class="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-[440px] items-center gap-3 rounded-card bg-card px-4 py-3 text-caption text-fg shadow-card"
        >
          <span class="min-w-0 flex-1">{{ 'common.pageStuck' | transloco }}</span>
          <button
            type="button"
            class="min-h-11 shrink-0 px-2 font-semibold text-accent-text"
            (click)="recovery.again()"
          >
            {{ 'common.retry' | transloco }}
          </button>
        </div>
      }
    </div>
  `,
})
export class App {
  protected readonly language = inject(LanguageService);
  protected readonly recovery = inject(PageRecovery);
}
