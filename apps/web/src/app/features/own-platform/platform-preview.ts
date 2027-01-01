import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { PLATFORM_COLORS, type PlatformColor } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { ThemeService } from '../../core/theme/theme.service';

/**
 * How a teacher's platform will look (M2.5a): its top bar with the logo and name, a course card
 * and the sign-in box, in the chosen colour and the current theme. Shown to the owner while
 * filling the form, and to the Super Admin before deciding.
 */
@Component({
  selector: 'app-platform-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'block' },
  template: `
    <figure class="m-0 flex flex-col gap-2">
      <div
        class="overflow-hidden rounded-row bg-canvas ring-1 ring-line"
        [style.--lx-accent]="tone().accent"
        [style.--lx-accent-text]="tone().text"
        [style.--lx-on-accent]="tone().on"
        aria-hidden="true"
      >
        <div class="flex items-center justify-between gap-3 bg-card px-4 py-3">
          <span class="flex min-w-0 items-center gap-2.5">
            <span
              class="flex size-9 flex-none items-center justify-center overflow-hidden rounded-[10px] bg-row text-body font-semibold text-muted"
            >
              @if (logoUrl(); as src) {
                <img [src]="src" alt="" class="size-full object-cover" />
              } @else {
                {{ initial() }}
              }
            </span>
            <span class="truncate text-body font-semibold"
              ><bdi>{{ name() || '…' }}</bdi></span
            >
          </span>
          <span
            class="flex-none rounded-full bg-accent px-3 py-1.5 text-tag font-semibold text-on-accent"
            >{{ 'ownPlatform.preview.signIn' | transloco }}</span
          >
        </div>
        <div class="grid gap-3 p-4 sm:grid-cols-[1fr_1fr]">
          <div class="flex flex-col gap-2 rounded-row bg-card p-3">
            <span class="h-16 rounded-[10px] bg-accent opacity-15"></span>
            <span class="text-caption font-semibold">{{
              'ownPlatform.preview.course' | transloco
            }}</span>
            <span class="flex items-center justify-between gap-2">
              <span class="num text-tag text-muted">{{
                'ownPlatform.preview.lessons' | transloco
              }}</span>
              <span class="text-tag font-semibold text-accent-text">{{
                'ownPlatform.preview.watch' | transloco
              }}</span>
            </span>
          </div>
          <div class="flex flex-col gap-2 rounded-row bg-card p-3">
            <span class="text-caption font-semibold">{{
              'ownPlatform.preview.welcome' | transloco
            }}</span>
            <span class="h-7 rounded-[8px] bg-row"></span>
            <span class="h-7 rounded-[8px] bg-row"></span>
            <span
              class="flex h-7 items-center justify-center rounded-full bg-accent text-tag font-semibold text-on-accent"
              >{{ 'ownPlatform.preview.enter' | transloco }}</span
            >
          </div>
        </div>
        <p class="m-0 pb-3 text-center text-[10px] text-muted">
          {{ 'ownPlatform.poweredBy' | transloco }}
        </p>
      </div>
      <figcaption class="text-tag text-muted">
        {{ 'ownPlatform.preview.caption' | transloco }}
        @if (host(); as h) {
          <bdi dir="ltr" class="font-medium text-fg">{{ h }}</bdi>
        }
      </figcaption>
    </figure>
  `,
})
export class PlatformPreview {
  private readonly theme = inject(ThemeService);

  readonly name = input.required<string>();
  readonly color = input.required<PlatformColor>();
  readonly logoUrl = input<string | null>(null);
  readonly host = input<string | null>(null);

  protected readonly initial = computed(() => this.name().trim().charAt(0) || '·');
  protected readonly tone = computed(() => {
    const c = PLATFORM_COLORS[this.color()];
    return this.theme.dark()
      ? { accent: c.dark, text: c.dark, on: c.onDark }
      : { accent: c.light, text: c.text, on: '#ffffff' };
  });
}
