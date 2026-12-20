import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/** One card on the sheet: the code as printed, and its QR drawn as one SVG path. */
export interface PrintCard {
  code: string;
  qr: { size: number; path: string };
}

export interface PrintSheet {
  teacher: string;
  title: string;
  access: string;
  redeemBy: string | null;
  link: string;
  cards: PrintCard[];
}

/**
 * Cut-out cards for printing a batch's codes on A4 (M2.2a), three across and seven down. The
 * sheet moves itself to the end of <body> so the print styles can hide everything else
 * (styles.css, `.lx-printing`); it is never shown on screen.
 */
@Component({
  selector: 'app-code-print-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'lx-print', 'aria-hidden': 'true' },
  template: `
    @let s = sheet();
    <div class="lx-print-grid">
      @for (card of s.cards; track card.code) {
        <div class="lx-print-card">
          <svg
            class="lx-print-qr"
            [attr.viewBox]="'-2 -2 ' + (card.qr.size + 4) + ' ' + (card.qr.size + 4)"
            shape-rendering="crispEdges"
          >
            <rect x="-2" y="-2" width="100%" height="100%" fill="#fff" />
            <path [attr.d]="card.qr.path" fill="#000" />
          </svg>
          <div class="lx-print-text">
            <span class="lx-print-teacher">{{ s.teacher }}</span>
            <span class="lx-print-title">{{ s.title }}</span>
            <span class="lx-print-code" dir="ltr">{{ card.code }}</span>
            <span class="lx-print-small">{{ s.access }}</span>
            @if (s.redeemBy) {
              <span class="lx-print-small">{{
                'codes.print.redeemBy' | transloco: { date: s.redeemBy }
              }}</span>
            }
            <span class="lx-print-small" dir="ltr">{{ s.link }}</span>
          </div>
        </div>
      }
    </div>
  `,
})
export class CodePrintSheet {
  readonly sheet = input.required<PrintSheet>();

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const body = inject(DOCUMENT).body;
    afterNextRender(() => body.appendChild(el));
    inject(DestroyRef).onDestroy(() => el.remove());
  }
}

/** A QR code as the size of its grid and one path of its dark squares. */
export async function drawQr(text: string): Promise<PrintCard['qr']> {
  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (qr.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
  }
  return { size, path };
}
