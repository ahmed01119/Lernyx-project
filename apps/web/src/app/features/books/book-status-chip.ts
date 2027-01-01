import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { BookStatus } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

/** A book's state as a small tag; red stays for actions (R1). */
@Component({
  selector: 'app-book-status-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'inline-flex' },
  template: `
    <span class="rounded-full px-2.5 py-0.5 text-tag font-medium" [class]="tone[status()]">
      {{ 'books.status.' + status() | transloco }}
    </span>
  `,
})
export class BookStatusChip {
  readonly status = input.required<BookStatus>();

  protected readonly tone: Record<BookStatus, string> = {
    DRAFT: 'bg-row text-muted',
    PUBLISHED: 'bg-positive-soft text-positive',
    ARCHIVED: 'bg-row text-muted',
  };
}
