import { afterNextRender, Directive, ElementRef, inject } from '@angular/core';

/** Focuses (and selects) an input that appears in place, e.g. an inline rename field. */
@Directive({ selector: '[appAutofocus]' })
export class Autofocus {
  constructor() {
    const element = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      element.focus();
      element.select?.();
    });
  }
}
