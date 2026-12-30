import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import type { BankList } from './bank-list';

/** Previous and next page of the bank's list; nothing when it fits on one. */
@Component({
  selector: 'app-bank-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Button],
  template: `
    @if (list().pages() > 1) {
      <nav class="flex items-center justify-center gap-3">
        <button
          appButton
          type="button"
          variant="ghost"
          size="sm"
          [disabled]="list().number() <= 1"
          (click)="list().go(list().number() - 1)"
        >
          {{ 'grading.previous' | transloco }}
        </button>
        <span class="num text-caption text-muted">{{
          'grading.pageOf'
            | transloco: { n: (list().number() | lxNumber), total: (list().pages() | lxNumber) }
        }}</span>
        <button
          appButton
          type="button"
          variant="ghost"
          size="sm"
          [disabled]="list().number() >= list().pages()"
          (click)="list().go(list().number() + 1)"
        >
          {{ 'grading.next' | transloco }}
        </button>
      </nav>
    }
  `,
})
export class BankPages {
  readonly list = input.required<BankList>();
}
