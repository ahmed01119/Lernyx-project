import { isDevMode } from '@angular/core';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@edu/shared';
import { provideTransloco } from '@jsverse/transloco';
import { BundledTranslationLoader } from './translation-loader';

/** The interface's texts, the same in the website and the phone app. */
export const provideTexts = () =>
  provideTransloco({
    config: {
      availableLangs: [...SUPPORTED_LOCALES],
      defaultLang: DEFAULT_LOCALE,
      fallbackLang: DEFAULT_LOCALE,
      reRenderOnLangChange: true,
      prodMode: !isDevMode(),
      missingHandler: { logMissingKey: isDevMode() },
    },
    loader: BundledTranslationLoader,
  });
