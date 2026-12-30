import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';

/** Letting a price be paid for as a gift (M8.4); the form has a `giftable` control. */
@Component({
  selector: 'app-gift-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe],
  template: `
    <label
      [formGroup]="form()"
      class="flex cursor-pointer items-start gap-2.5 rounded-row bg-row p-4"
    >
      <input type="checkbox" class="lx-checkbox mt-0.5 flex-none" formControlName="giftable" />
      <span class="flex flex-col">
        <span class="text-body font-medium">{{ 'gifts.allow' | transloco }}</span>
        <span class="text-caption text-muted">{{ 'gifts.allowHint' | transloco }}</span>
      </span>
    </label>
  `,
})
export class GiftField {
  readonly form = input.required<FormGroup>();
}
