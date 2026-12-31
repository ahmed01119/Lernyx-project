import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { POLICY_VERSION } from '@edu/shared';
import { LanguageService } from '../../core/i18n/language.service';
import { OPERATOR } from '../../core/operator';
import { LEGAL_TEXTS, type LegalDocument } from './legal.texts';

/** The terms of use or the privacy policy (M11.6, D125), on its page or over another one. */
@Component({
  selector: 'app-legal-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <article class="mx-auto flex max-w-[680px] flex-col gap-5">
      <header class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'legal.' + document() | transloco }}</h1>
        <p class="m-0 text-caption text-muted">
          {{ 'legal.updated' | transloco }}
          <bdi class="num" dir="ltr">{{ version }}</bdi>
        </p>
        <p class="m-0 mt-1 leading-[1.8]">{{ text().intro }}</p>
      </header>
      @for (section of text().sections; track section.title) {
        <section class="flex flex-col gap-2">
          <h2 class="m-0 text-heading font-semibold">{{ section.title }}</h2>
          @if (section.list) {
            <ul class="m-0 flex list-disc flex-col gap-1.5 ps-5 leading-[1.8]">
              @for (line of section.body; track line) {
                <li>{{ line }}</li>
              }
            </ul>
          } @else {
            @for (line of section.body; track line) {
              <p class="m-0 leading-[1.8]">{{ line }}</p>
            }
          }
        </section>
      }
      @if (operator; as o) {
        <section class="flex flex-col gap-1 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'legal.contact' | transloco }}</h2>
          <p class="m-0">
            <bdi>{{ o.name }}</bdi>
          </p>
          <p class="m-0">
            <bdi>{{ o.address }}</bdi>
          </p>
          <a [href]="'mailto:' + o.email" class="self-start font-medium text-fg"
            ><bdi dir="ltr">{{ o.email }}</bdi></a
          >
        </section>
      }
    </article>
  `,
})
export class LegalTextView {
  readonly document = input.required<LegalDocument>();

  private readonly language = inject(LanguageService);
  protected readonly operator = inject(OPERATOR);
  protected readonly version = POLICY_VERSION;
  protected readonly text = computed(() => LEGAL_TEXTS[this.document()][this.language.lang()]);
}
