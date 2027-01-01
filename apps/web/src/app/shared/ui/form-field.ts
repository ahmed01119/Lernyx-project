import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * Label, control, hint and translated error for one form field. The error is a field error code
 * (FIELD_ERROR_CODES), from the client check or from the API.
 */
@Component({
  selector: 'app-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex flex-col gap-1.5' },
  template: `
    <label [attr.for]="for()" class="text-caption font-medium">
      {{ label() }}
      @if (optional()) {
        <span class="font-normal text-muted">({{ 'common.optional' | transloco }})</span>
      }
    </label>
    <ng-content />
    @if (error()) {
      <span [id]="for() + '-error'" class="text-caption text-accent-text">{{
        'fields.' + error() | transloco
      }}</span>
    } @else if (hint()) {
      <span [id]="for() + '-hint'" class="text-caption text-muted">{{ hint() }}</span>
    }
  `,
})
export class FormField {
  readonly for = input.required<string>();
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly error = input<string | null | undefined>(null);
  readonly optional = input(false);
  /** id for aria-describedby on the control. */
  readonly describedBy = computed(() =>
    this.error() ? `${this.for()}-error` : `${this.for()}-hint`,
  );
}
