import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  type ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../../shared/ui/icon';
import { LegalTextView } from './legal-text';
import type { LegalDocument } from './legal.texts';

/**
 * The same words over the page being used, so signing up keeps what was typed; and in the phone
 * app, which has no public pages. Escape closes it, and Android's back button (PhoneFrame).
 */
@Component({
  selector: 'app-legal-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon, LegalTextView],
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <!-- Opened as modal: over everything, whatever it is inside, and focus stays in it. The role is
         what PhoneFrame looks for. -->
    <dialog
      #sheet
      role="dialog"
      (cancel)="$event.preventDefault(); closed.emit()"
      [attr.aria-label]="'legal.' + document() | transloco"
      class="m-0 flex h-[100dvh] max-h-none w-full max-w-none flex-col border-0 bg-canvas p-0 pt-[var(--lx-safe-top,0px)] text-start text-fg"
    >
      <div class="flex flex-none justify-end px-3 py-2">
        <button
          #close
          type="button"
          class="flex size-11 items-center justify-center rounded-full border-0 bg-transparent text-fg hover:bg-card"
          [attr.aria-label]="'legal.close' | transloco"
          (click)="closed.emit()"
        >
          <app-icon name="close" [size]="20" />
        </button>
      </div>
      <!-- Can be scrolled from a keyboard: nothing in it takes focus until the end. -->
      <div
        tabindex="0"
        class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(2.5rem+var(--lx-safe-bottom,0px))]"
      >
        <app-legal-text [document]="document()" />
      </div>
    </dialog>
  `,
})
export class LegalSheet {
  readonly document = input.required<LegalDocument>();
  readonly closed = output();

  private readonly sheet = viewChild.required<ElementRef<HTMLDialogElement>>('sheet');
  private readonly closeButton = viewChild.required<ElementRef<HTMLElement>>('close');

  constructor() {
    const page = inject(DOCUMENT);
    const before = page.activeElement;
    afterNextRender(() => {
      this.sheet().nativeElement.showModal();
      this.closeButton().nativeElement.focus();
    });
    inject(DestroyRef).onDestroy(() => {
      if (before instanceof HTMLElement) before.focus();
    });
  }
}
