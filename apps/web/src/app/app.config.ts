import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideClientHydration, withNoIncrementalHydration } from '@angular/platform-browser';
import {
  provideRouter,
  withComponentInputBinding,
  withNavigationErrorHandler,
  withViewTransitions,
} from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { routes } from './app.routes';
import { apiInterceptor } from './core/api/api.interceptor';
import { AuthService } from './core/auth/auth.service';
import { LanguageService } from './core/i18n/language.service';
import { provideTexts } from './core/i18n/provide-texts';
import { PageRecovery } from './core/navigation/page-recovery';
import { PlatformContext } from './core/platform/platform-context';
import { ThemeService } from './core/theme/theme.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      // Page changes use view transitions (the auth card morphs between pages); reduced motion
      // turns the animations off in styles.css.
      withViewTransitions({ skipInitialTransition: true }),
      withNavigationErrorHandler((error) => inject(PageRecovery).onError(error)),
    ),
    // Not used here, and it writes inline scripts that differ from page to page, which the pages'
    // security policy would have to let through one by one (content-security.ts).
    provideClientHydration(withNoIncrementalHydration()),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor])),
    provideTexts(),
    provideAppInitializer(async () => {
      // Language and theme first (they set <html lang dir class>), then the saved session and the site.
      // Translations load before the first render, so no raw keys flash on screen.
      inject(ThemeService);
      const language = inject(LanguageService);
      const transloco = inject(TranslocoService);
      const auth = inject(AuthService);
      // Which site this is (M2.5b): Lernova, or a teacher's own platform with its own colour.
      const platform = inject(PlatformContext);
      await Promise.all([
        firstValueFrom(transloco.load(language.lang())),
        auth.restore(),
        platform.load(),
      ]);
    }),
  ],
};
