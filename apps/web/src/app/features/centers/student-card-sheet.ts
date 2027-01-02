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
import { TranslocoPipe } from '@jsverse/transloco';
import type { CardSheet } from '@edu/shared';
import { drawQr, type PrintCard } from '../codes/code-print-sheet';

export interface PrintedStudentCard {
  number: number;
  name: string;
  qr: PrintCard['qr'];
}

export interface StudentCardPrint {
  center: string;
  cards: PrintedStudentCard[];
}

/**
 * Students' cards for printing on A4 (M5.6a): the size of an ID card, two across and five down,
 * each with the center's name, the student's name and number, and the QR the desk scans. Moves to
 * the end of <body> like the code cards, so the print styles hide everything else.
 */
@Component({
  selector: 'app-student-card-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'lx-print', 'aria-hidden': 'true' },
  template: `
    @let s = sheet();
    <div class="lx-card-grid">
      @for (card of s.cards; track card.number) {
        <div class="lx-card">
          <div class="lx-card-text">
            <span class="lx-card-center">{{ s.center }}</span>
            <span class="lx-card-name">{{ card.name }}</span>
            <span class="lx-card-label">{{ 'cards.number' | transloco }}</span>
            <span class="lx-card-number">{{ card.number }}</span>
            <span class="lx-card-small">{{ 'cards.hint' | transloco }}</span>
          </div>
          <svg
            class="lx-card-qr"
            [attr.viewBox]="'-2 -2 ' + (card.qr.size + 4) + ' ' + (card.qr.size + 4)"
            shape-rendering="crispEdges"
          >
            <rect x="-2" y="-2" width="100%" height="100%" fill="#fff" />
            <path [attr.d]="card.qr.path" fill="#000" />
          </svg>
        </div>
      }
    </div>
  `,
})
export class StudentCardSheet {
  readonly sheet = input.required<StudentCardPrint>();

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const body = inject(DOCUMENT).body;
    afterNextRender(() => body.appendChild(el));
    inject(DestroyRef).onDestroy(() => el.remove());
  }
}

/** Prints a sheet of cards: the page that shows `sheet()` renders it, then the browser prints. */
@Injectable({ providedIn: 'root' })
export class CardPrinter {
  private readonly document = inject(DOCUMENT);
  readonly sheet = signal<StudentCardPrint | null>(null);

  async print(from: CardSheet): Promise<void> {
    const cards = await Promise.all(
      from.cards.map(async (c) => ({ number: c.number, name: c.name, qr: await drawQr(c.code) })),
    );
    this.sheet.set({ center: from.center, cards });
    // Let the sheet render and move into place, then print and clear it.
    await new Promise((r) => setTimeout(r, 150));
    const body = this.document.body;
    body.classList.add('lx-printing');
    const done = () => {
      body.classList.remove('lx-printing');
      this.sheet.set(null);
    };
    this.document.defaultView?.addEventListener('afterprint', done, { once: true });
    this.document.defaultView?.print();
  }
}
