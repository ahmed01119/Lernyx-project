import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Button } from './button';
import { Icon, type IconName } from './icon';

/**
 * Standard UX states used by every page and list (section 12, D71): loading skeleton, empty state
 * with the next action, and error state with retry.
 */
@Component({
  selector: 'app-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <div class="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span class="flex size-12 items-center justify-center rounded-full bg-row text-muted">
        <app-icon [name]="icon()" [size]="22" />
      </span>
      <h2 class="m-0 text-heading font-semibold">{{ title() }}</h2>
      @if (body()) {
        <p class="m-0 max-w-md text-caption text-muted">{{ body() }}</p>
      }
      <ng-content />
    </div>
  `,
})
export class EmptyState {
  readonly icon = input<IconName>('inbox');
  readonly title = input.required<string>();
  readonly body = input<string>('');
}

@Component({
  selector: 'app-error-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Button, TranslocoPipe],
  template: `
    <div role="alert" class="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span
        class="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-text"
      >
        <app-icon name="alert" [size]="22" />
      </span>
      <h2 class="m-0 text-heading font-semibold">{{ 'state.errorTitle' | transloco }}</h2>
      <p class="m-0 max-w-md text-caption text-muted">{{ messageKey() | transloco }}</p>
      <button appButton type="button" variant="outline" size="sm" (click)="retry.emit()">
        {{ 'common.retry' | transloco }}
      </button>
    </div>
  `,
})
export class ErrorState {
  readonly messageKey = input('state.errorBody');
  readonly retry = output();
}

@Component({
  selector: 'app-skeleton-rows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [],
  template: `
    <div class="flex flex-col gap-3" aria-busy="true">
      @for (row of rowsArray(); track $index) {
        <div class="flex items-center gap-3 rounded-row bg-row p-3">
          <span class="lx-skeleton size-9 flex-none"></span>
          <div class="flex flex-1 flex-col gap-2">
            <span class="lx-skeleton h-3 w-2/5"></span>
            <span class="lx-skeleton h-2.5 w-1/4"></span>
          </div>
        </div>
      }
    </div>
  `,
})
export class SkeletonRows {
  readonly rows = input(3);
  protected rowsArray(): number[] {
    return Array.from({ length: this.rows() }, (_, i) => i);
  }
}
