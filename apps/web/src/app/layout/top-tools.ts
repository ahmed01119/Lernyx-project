import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../core/i18n/language.service';
import { PlatformContext } from '../core/platform/platform-context';
import { ThemeService } from '../core/theme/theme.service';
import { LOGO_EN, LOGO_MARK } from '../shared/brand/logo-paths';
import { Icon } from '../shared/ui/icon';

/**
 * The Lernova logo: the mark (an open book, a reader and a star) in the accent colour, with
 * «LERNOVA» in English or «لـيـرنُفـــا» in Arabic in the text colour, so it follows light and dark
 * mode. Source files: docs/brand. On a teacher's own platform (M2.5b) the teacher's logo and name
 * show in its place, except where `lernova` asks for the logo ("Powered by Lernova").
 */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex items-center',
    '[style.--lx-accent]': 'ownRed()',
  },
  template: `
    @if (brand(); as b) {
      <span class="flex min-w-0 items-center gap-2.5">
        <span
          class="flex flex-none items-center justify-center overflow-hidden rounded-[10px] bg-row font-semibold text-muted"
          [style.width.px]="height() * 1.5"
          [style.height.px]="height() * 1.5"
        >
          @if (b.logoUrl) {
            <img [src]="b.logoUrl" alt="" class="size-full object-cover" />
          } @else {
            {{ b.name.charAt(0) }}
          }
        </span>
        <bdi
          class="truncate font-semibold text-fg"
          [style.font-size.px]="Math.max(15, height() * 0.75)"
          >{{ b.name }}</bdi
        >
      </span>
    } @else if (language.lang() === 'ar') {
      <span class="flex items-center gap-[0.3em] text-fg" role="img" aria-label="ليرنُفا">
        <svg
          [attr.viewBox]="'0 0 ' + mark.w + ' ' + mark.h"
          [style.height.px]="height() * 1.3"
          aria-hidden="true"
          class="block w-auto"
        >
          <path fill="var(--lx-accent)" fill-rule="evenodd" [attr.d]="mark.d" />
        </svg>
        <span
          class="font-bold leading-none whitespace-nowrap"
          aria-hidden="true"
          [style.font-size.px]="height() * 0.95"
          >لـيـرنُفـــا</span
        >
      </span>
    } @else {
      <svg
        [attr.viewBox]="'0 0 ' + en.w + ' ' + en.h"
        [style.height.px]="height() * 1.15"
        role="img"
        aria-label="Lernova"
        class="block w-auto text-fg"
      >
        <path fill="currentColor" fill-rule="evenodd" [attr.d]="en.letters" />
        <path fill="var(--lx-accent)" fill-rule="evenodd" [attr.d]="en.mark" />
      </svg>
    }
  `,
})
export class Logo {
  protected readonly language = inject(LanguageService);
  private readonly platform = inject(PlatformContext);
  /** Height of the logo in px; the Arabic one is sized to look the same. */
  readonly height = input(26);
  /** Always the Lernova logo, also on a teacher's platform. */
  readonly lernova = input(false);
  protected readonly brand = computed(() => (this.lernova() ? null : this.platform.brand()));
  protected readonly Math = Math;
  private readonly theme = inject(ThemeService);
  /** The logo keeps Lernova's red on a platform with another colour (styles.css values). */
  protected readonly ownRed = computed(() => {
    if (!this.lernova() || !this.platform.brand()) return null;
    return this.theme.dark() ? '#ff5a5f' : '#e5383b';
  });
  protected readonly en = LOGO_EN;
  protected readonly mark = LOGO_MARK;
}

/**
 * Language and theme switches (option B): no background until hovered; the language as a short
 * label (EN / AR), the theme as an icon.
 */
@Component({
  selector: 'app-top-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe],
  host: { class: 'flex items-center gap-0.5' },
  template: `
    <button
      type="button"
      (click)="language.toggle()"
      [attr.aria-label]="'common.switchLanguage' | transloco"
      class="h-9 min-w-9 rounded-full border-0 bg-transparent px-3 text-caption font-semibold text-muted transition-colors duration-150 hover:bg-row hover:text-fg active:scale-[0.97]"
    >
      {{ otherLanguage() }}
    </button>
    <button
      type="button"
      (click)="theme.toggle($event)"
      [attr.aria-label]="'common.toggleTheme' | transloco"
      [attr.aria-pressed]="theme.dark()"
      class="flex size-9 items-center justify-center rounded-full border-0 bg-transparent text-muted transition-colors duration-150 hover:bg-row hover:text-fg active:scale-[0.97]"
    >
      <app-icon [name]="theme.dark() ? 'sun' : 'moon'" [size]="18" />
    </button>
  `,
})
export class TopTools {
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  protected readonly otherLanguage = computed(() => (this.language.lang() === 'ar' ? 'EN' : 'AR'));
}
