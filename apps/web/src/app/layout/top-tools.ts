import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../core/i18n/language.service';
import { ThemeService } from '../core/theme/theme.service';
import { Icon } from '../shared/ui/icon';

/** Logo mark + name (round 6: red rounded square). */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'flex items-center gap-2.5' },
  template: `
    <span class="flex size-8 items-center justify-center rounded-[10px] bg-accent text-on-accent">
      <app-icon name="book" [size]="18" [stroke]="2" />
    </span>
    <span class="font-['IBM_Plex_Sans'] text-[17px] font-semibold" dir="ltr">Lernyx</span>
  `,
})
export class Logo {}

/** Language and theme switches, as round buttons on the canvas (auth pages, small screens). */
@Component({
  selector: 'app-top-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe],
  host: { class: 'flex items-center gap-2' },
  template: `
    <button
      type="button"
      (click)="language.toggle()"
      [attr.aria-label]="'common.switchLanguage' | transloco"
      class="h-9 rounded-full border-0 bg-card px-3 text-caption shadow-card transition-colors duration-150 hover:bg-row active:scale-[0.97]"
    >
      {{ 'common.otherLanguage' | transloco }}
    </button>
    <button
      type="button"
      (click)="theme.toggle($event)"
      [attr.aria-label]="'common.toggleTheme' | transloco"
      [attr.aria-pressed]="theme.dark()"
      class="flex size-9 items-center justify-center rounded-full border-0 bg-card shadow-card transition-colors duration-150 hover:bg-row active:scale-[0.97]"
    >
      <app-icon [name]="theme.dark() ? 'sun' : 'moon'" [size]="17" />
    </button>
    @if (extra()) {
      <ng-content />
    }
  `,
})
export class TopTools {
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  readonly extra = input(false);
}
