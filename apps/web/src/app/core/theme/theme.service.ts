import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';

/** localStorage key; index.html reads it before the first paint. */
export const THEME_STORAGE_KEY = 'lx.theme';

const REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * Light / dark / follow-system (D15). The `dark` class on <html> switches the colour tokens in
 * styles.css and PrimeNG's dark scheme. Switching grows the new theme as a circle from the click
 * point (View Transitions), or switches at once when motion is reduced or unsupported.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly media = this.browser ? matchMedia('(prefers-color-scheme: dark)') : null;

  readonly mode = signal<ThemeMode>(this.saved());
  readonly dark = signal(this.resolve(this.mode()));

  constructor() {
    this.apply(this.dark());
    this.media?.addEventListener('change', () => {
      if (this.mode() === 'system') this.setDark(this.resolve('system'));
    });
  }

  /** Flips between light and dark and remembers the choice. */
  toggle(event?: MouseEvent): void {
    const next = !this.dark();
    this.mode.set(next ? 'dark' : 'light');
    if (this.browser) localStorage.setItem(THEME_STORAGE_KEY, this.mode());
    this.setDark(next, event);
  }

  private setDark(dark: boolean, event?: MouseEvent): void {
    const doc = this.document;
    const reduce = this.browser && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!this.browser || reduce || !doc.startViewTransition || !event) {
      this.dark.set(dark);
      this.apply(dark);
      return;
    }
    const x = event.clientX;
    const y = event.clientY;
    const root = doc.documentElement;
    root.classList.add('lx-theme-switch');
    const transition = doc.startViewTransition(() => {
      this.dark.set(dark);
      this.apply(dark);
    });
    void transition.finished.finally(() => root.classList.remove('lx-theme-switch'));
    transition.ready
      .then(() => {
        const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        doc.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 560, easing: REVEAL_EASING, pseudoElement: '::view-transition-new(root)' },
        );
      })
      .catch(() => undefined);
  }

  private saved(): ThemeMode {
    if (!this.browser) return 'system';
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  }

  private resolve(mode: ThemeMode): boolean {
    return mode === 'dark' || (mode === 'system' && !!this.media?.matches);
  }

  private apply(dark: boolean): void {
    this.document.documentElement.classList.toggle('dark', dark);
  }
}
