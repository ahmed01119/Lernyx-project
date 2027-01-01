import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { OPERATOR } from '../../core/operator';

/** The terms and the privacy policy at the foot of public pages; nothing until they are published. */
@Component({
  selector: 'app-legal-links',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  host: { class: 'contents' },
  template: `
    @if (published) {
      @for (d of ['terms', 'privacy']; track d) {
        <a
          [routerLink]="'/' + d"
          class="text-tag text-muted no-underline hover:text-fg hover:underline"
          >{{ 'legal.' + d | transloco }}</a
        >
      }
    }
  `,
})
export class LegalLinks {
  protected readonly published = inject(OPERATOR) !== null;
}
