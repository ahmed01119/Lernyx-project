import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { apiInterceptor } from '../core/api/api.interceptor';
import { LanguageService } from '../core/i18n/language.service';
import { provideTexts } from '../core/i18n/provide-texts';
import { NATIVE_APP, type NativeApp } from '../core/native/native-app';
import { ThemeService } from '../core/theme/theme.service';
import { AppGate } from './app-gate';
import { nativeInterceptor } from './native.interceptor';
import { nativeRoutes } from './native.routes';

/** The phone app's own configuration: no server rendering, no teacher platforms. */
export const nativeConfig = (phone: NativeApp): ApplicationConfig => ({
  providers: [
    { provide: NATIVE_APP, useValue: phone },
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      nativeRoutes,
      withComponentInputBinding(),
      // `slug` belongs to the parent route of a course's pages.
      withRouterConfig({ paramsInheritanceStrategy: 'always' }),
    ),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor, nativeInterceptor])),
    provideTexts(),
    provideAppInitializer(async () => {
      inject(ThemeService);
      const language = inject(LanguageService);
      const transloco = inject(TranslocoService);
      const gate = inject(AppGate);
      await Promise.all([firstValueFrom(transloco.load(language.lang())), gate.enter()]);
    }),
  ],
});
