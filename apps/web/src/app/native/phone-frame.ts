import { DOCUMENT, Location } from '@angular/common';
import { effect, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { ThemeService } from '../core/theme/theme.service';

/** Pages with nothing behind them: the back button leaves the app there. */
const FIRST_PAGES = new Set(['/', '/learn', '/family', '/auth/login', '/website-only']);

export function isFirstPage(url: string): boolean {
  return FIRST_PAGES.has(url.split(/[?#]/)[0] ?? '');
}

/** Ties the pages to the phone: Android's back button, and the clock and battery's colour. */
@Injectable({ providedIn: 'root' })
export class PhoneFrame {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly document = inject(DOCUMENT);
  private readonly theme = inject(ThemeService);

  constructor() {
    void App.addListener('backButton', ({ canGoBack }) => this.back(canGoBack));
    effect(() => {
      // `Dark` is light text, for a dark page.
      const style = this.theme.dark() ? SystemBarsStyle.Dark : SystemBarsStyle.Light;
      void SystemBars.setStyle({ style });
    });
  }

  private back(canGoBack: boolean): void {
    if (this.document.fullscreenElement) {
      void this.document.exitFullscreen();
      return;
    }
    // What is open over the page closes first, as with Escape on a keyboard.
    if (this.document.querySelector('[role="dialog"], [data-fills]')) {
      this.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return;
    }
    if (isFirstPage(this.router.url)) void App.minimizeApp();
    else if (canGoBack) this.location.back();
    else void this.router.navigateByUrl('/');
  }
}
