import { Injectable } from '@angular/core';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';

/**
 * Translations are bundled with the app (one lazy chunk per language), so they load the same way
 * in the browser and during server rendering, without an HTTP call.
 */
@Injectable({ providedIn: 'root' })
export class BundledTranslationLoader implements TranslocoLoader {
  getTranslation(lang: string): Promise<Translation> {
    const file = lang === 'en' ? import('./en.json') : import('./ar.json');
    return file.then((m) => m.default as Translation);
  }
}
