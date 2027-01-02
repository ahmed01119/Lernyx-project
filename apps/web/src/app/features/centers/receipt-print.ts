import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injectable,
  afterNextRender,
  inject,
  input,
  signal,
} from '@angular/core';
import type { PrintedReceipt } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { PoundsPipe } from './schedule-format';

/**
 * A receipt from the desk (M5.8), 72 mm wide so it fits a receipt printer's roll as well as the
 * top of an A4 sheet. Moves to the end of <body> like the cards, so the print styles hide the rest.
 */
@Component({
  selector: 'app-receipt-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, PoundsPipe],
  host: { class: 'lx-print', 'aria-hidden': 'true' },
  template: `
    @let p = printed();
    <div class="lx-receipt">
      <strong class="lx-receipt-center">{{ p.center }}</strong>
      <span>{{ 'pay.receipt.title' | transloco: { number: p.receipt.number } }}</span>
      <span>{{ p.receipt.at | lxDate: dateTime }}</span>
      <hr />
      <span>{{ p.student.fullName }}</span>
      <span>{{ 'cards.number' | transloco }}: {{ p.student.number }}</span>
      <hr />
      <strong class="lx-receipt-amount">{{
        'pay.pounds' | transloco: { amount: (p.receipt.amountPiasters | lxPounds) }
      }}</strong>
      <span>{{ 'pay.method.' + p.receipt.method | transloco }}</span>
      @if (p.receipt.note) {
        <span>{{ p.receipt.note }}</span>
      }
      <hr />
      @if (p.owedPiasters) {
        <span>{{ 'pay.owed' | transloco: { amount: (p.owedPiasters | lxPounds) } }}</span>
      } @else if (p.creditPiasters) {
        <span>{{ 'pay.credit' | transloco: { amount: (p.creditPiasters | lxPounds) } }}</span>
      } @else {
        <span>{{ 'pay.paidUp' | transloco }}</span>
      }
      <span class="lx-receipt-small">{{
        'pay.receipt.by' | transloco: { name: p.receipt.by }
      }}</span>
      @if (p.receipt.voided) {
        <strong>{{ 'pay.voidedTag' | transloco }}</strong>
      }
    </div>
  `,
})
export class ReceiptSheet {
  readonly printed = input.required<PrintedReceipt>();
  protected readonly dateTime = CAIRO_DATE_TIME;

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const body = inject(DOCUMENT).body;
    afterNextRender(() => body.appendChild(el));
    inject(DestroyRef).onDestroy(() => el.remove());
  }
}

/** Prints a receipt: the page that shows `receipt()` renders it, then the browser prints. */
@Injectable({ providedIn: 'root' })
export class ReceiptPrinter {
  private readonly document = inject(DOCUMENT);
  readonly receipt = signal<PrintedReceipt | null>(null);

  async print(printed: PrintedReceipt): Promise<void> {
    this.receipt.set(printed);
    await new Promise((r) => setTimeout(r, 150));
    const body = this.document.body;
    body.classList.add('lx-printing');
    const done = () => {
      body.classList.remove('lx-printing');
      this.receipt.set(null);
    };
    this.document.defaultView?.addEventListener('afterprint', done, { once: true });
    this.document.defaultView?.print();
  }
}
