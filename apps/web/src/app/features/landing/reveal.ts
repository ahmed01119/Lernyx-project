import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  PLATFORM_ID,
} from '@angular/core';

/**
 * Fades an element in the first time it scrolls into view. Only in the browser, so the
 * prerendered page (and a visitor without JavaScript) shows everything at once.
 */
@Directive({ selector: '[appReveal]' })
export class Reveal {
  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') return;
      el.classList.add('lx-reveal');
      const io = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return;
          el.classList.add('lx-revealed');
          io.disconnect();
        },
        { rootMargin: '0px 0px -12% 0px' },
      );
      io.observe(el);
      destroyRef.onDestroy(() => io.disconnect());
    });
  }
}
