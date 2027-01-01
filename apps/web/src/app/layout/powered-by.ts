import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { PlatformContext } from '../core/platform/platform-context';
import { Logo } from './top-tools';

/**
 * "Powered by Lernova" at the foot of a teacher's own platform (M2.5b, D84): small, linking to
 * Lernova itself. Shows nothing on Lernova.
 */
@Component({
  selector: 'app-powered-by',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Logo],
  host: { class: 'contents' },
  template: `
    @if (platform.brand(); as b) {
      <a
        [href]="b.mainUrl"
        class="inline-flex items-center gap-2 text-caption text-muted no-underline hover:text-fg"
      >
        {{ 'platformSite.poweredBy' | transloco }} <app-logo [height]="15" [lernova]="true" />
      </a>
    }
  `,
})
export class PoweredBy {
  protected readonly platform = inject(PlatformContext);
}
