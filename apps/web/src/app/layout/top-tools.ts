import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../core/i18n/language.service';
import { PlatformContext } from '../core/platform/platform-context';
import { ThemeService } from '../core/theme/theme.service';
import { LOGO_AR, LOGO_EN } from '../shared/brand/logo-paths';
import { Icon } from '../shared/ui/icon';

let logoId = 0;

/**
 * The Lernyx wordmark: «Lernyx» in English, «لــيرنكــسـ» in Arabic. Letters take the text colour
 * and the accent part (the x, the final seen) the accent colour, so it follows light and dark mode.
 * Source files: docs/brand. On a teacher's own platform (M2.5b) the teacher's logo and name show
 * in its place, except where `lernyx` asks for the wordmark ("Powered by Lernyx").
 */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex items-center',
    '[style.--lx-accent]': 'ownRed()?.accent',
    '[style.--lx-accent-deep]': 'ownRed()?.deep',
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
      <svg
        [attr.viewBox]="'0 0 ' + ar.w + ' ' + ar.h"
        [style.height.px]="height() * 1.18"
        role="img"
        aria-label="ليرنكس"
        class="block w-auto text-fg"
      >
        <path fill="currentColor" [attr.d]="ar.ink" />
        <path fill="var(--lx-accent)" [attr.d]="ar.accent" />
      </svg>
    } @else {
      <svg
        [attr.viewBox]="'0 0 ' + en.w + ' ' + en.h"
        [style.height.px]="height()"
        role="img"
        aria-label="Lernyx"
        class="block w-auto text-fg"
      >
        <defs>
          <radialGradient
            [attr.id]="gradientId"
            gradientUnits="userSpaceOnUse"
            [attr.cx]="en.cross[0]"
            [attr.cy]="en.cross[1]"
            [attr.r]="en.radius"
          >
            <stop offset="0" stop-color="var(--lx-accent)" />
            <stop offset="1" stop-color="var(--lx-accent-deep)" />
          </radialGradient>
        </defs>
        <path fill="currentColor" [attr.d]="en.letters" />
        <path [attr.fill]="gradientUrl" [attr.d]="en.back" />
        <path fill="var(--lx-accent)" [attr.d]="en.front" />
      </svg>
    }
  `,
})
export class Logo {
  protected readonly language = inject(LanguageService);
  private readonly platform = inject(PlatformContext);
  /** Height of the English wordmark in px; the Arabic one is sized to look the same. */
  readonly height = input(26);
  /** Always the Lernyx wordmark, also on a teacher's platform. */
  readonly lernyx = input(false);
  protected readonly brand = computed(() => (this.lernyx() ? null : this.platform.brand()));
  protected readonly Math = Math;
  private readonly theme = inject(ThemeService);
  /** The wordmark keeps Lernyx's red on a platform with another colour (styles.css values). */
  protected readonly ownRed = computed(() => {
    if (!this.lernyx() || !this.platform.brand()) return null;
    return this.theme.dark()
      ? { accent: '#ff5a5f', deep: '#b8262c' }
      : { accent: '#e5383b', deep: '#a3161c' };
  });
  protected readonly en = LOGO_EN;
  protected readonly ar = LOGO_AR;
  protected readonly gradientId = `lx-logo-${++logoId}`;
  protected readonly gradientUrl = `url(#${this.gradientId})`;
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
