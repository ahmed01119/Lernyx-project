import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { LanguageService } from '../../core/i18n/language.service';
import { PlatformContext } from '../../core/platform/platform-context';
import { PoweredBy } from '../../layout/powered-by';
import { LegalLinks } from '../legal/legal-links';
import { Logo, TopTools } from '../../layout/top-tools';
import { Button } from '../../shared/ui/button';

/** Top bar and footer around the public teacher and course pages (M1.4b), like the landing page. */
@Component({
  selector: 'app-public-frame',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Logo, TopTools, Button, PoweredBy, LegalLinks],
  host: { class: 'flex min-h-dvh flex-col' },
  template: `
    <!-- Top bar keeps the Arabic arrangement in both languages (D73). -->
    <header
      dir="rtl"
      class="mx-auto flex h-16 w-full max-w-[1100px] items-center justify-between gap-4 px-5 sm:px-8"
    >
      <a
        routerLink="/"
        class="flex items-center"
        [attr.aria-label]="'publicPages.home' | transloco"
      >
        <app-logo [height]="24" />
      </a>
      <div class="flex items-center gap-1 sm:gap-2">
        <app-top-tools />
        @if (auth.status() === 'authenticated') {
          <a appButton variant="ink" size="sm" routerLink="/" class="whitespace-nowrap">
            {{ 'publicPages.myHome' | transloco }}
          </a>
        } @else {
          <span class="hidden sm:block">
            <a
              appButton
              variant="ghost"
              size="sm"
              routerLink="/auth/login"
              class="whitespace-nowrap"
            >
              {{ 'landing.nav.login' | transloco }}
            </a>
          </span>
          <a
            appButton
            variant="accent"
            size="sm"
            routerLink="/auth/register"
            class="whitespace-nowrap"
          >
            {{ 'landing.nav.register' | transloco }}
          </a>
        }
      </div>
    </header>
    <main
      class="mx-auto w-full max-w-[1100px] flex-1 px-5 pb-12 sm:px-8"
      [attr.dir]="language.dir()"
    >
      <ng-content />
    </main>
    <footer
      class="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-line px-5 py-6 text-caption text-muted"
      [attr.dir]="language.dir()"
    >
      @if (platform.brand()) {
        <app-powered-by />
      } @else {
        <a
          routerLink="/"
          class="inline-flex items-center gap-2 text-muted no-underline hover:text-fg"
        >
          {{ 'publicPages.poweredBy' | transloco }} <app-logo [height]="16" />
        </a>
      }
      <app-legal-links />
    </footer>
  `,
})
export class PublicFrame {
  protected readonly auth = inject(AuthService);
  protected readonly language = inject(LanguageService);
  protected readonly platform = inject(PlatformContext);
}
