import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { PageMeta } from '../public/page-meta';
import { PublicFrame } from '../public/public-frame';
import { LegalTextView } from './legal-text';
import { LEGAL_TEXTS, type LegalDocument } from './legal.texts';

/** `/privacy` and `/terms` (M11.6, D125), for anyone; the stores link to them. */
@Component({
  selector: 'app-legal-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PublicFrame, LegalTextView],
  template: `
    <app-public-frame>
      <app-legal-text class="block pt-4" [document]="document()" />
    </app-public-frame>
  `,
})
export class LegalPage {
  /** From the route's data. */
  readonly document = input.required<LegalDocument>();

  constructor() {
    const texts = inject(TranslocoService);
    const language = inject(LanguageService);
    const meta = inject(PageMeta);
    effect(() => {
      meta.set({
        title: `${texts.translate('legal.' + this.document())} · Lernova`,
        description: LEGAL_TEXTS[this.document()][language.lang()].intro,
      });
    });
  }
}
