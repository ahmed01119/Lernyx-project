import { afterNextRender, Directive, ElementRef, inject, input } from '@angular/core';

/**
 * Focuses (and selects) an input that appears in place, e.g. an inline rename field.
 * `[appAutofocus]="false"` leaves it alone, for a form that focuses a different field per mode.
 */
@Directive({ selector: '[appAutofocus]' })
export class Autofocus {
  readonly appAutofocus = input(true, { transform: (value: boolean | '') => value !== false });

  constructor() {
    const element = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      if (!this.appAutofocus()) return;
      element.focus();
      element.select?.();
    });
  }
}
