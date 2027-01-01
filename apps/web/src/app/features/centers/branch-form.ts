import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  output,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { type BranchDetail, GOVERNORATES, normalizeEgyptianMobile } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { FormState, minLength, required } from '../auth/form-helpers';
import { BranchesApi } from './branches.api';
import { GovernoratePipe } from './governorate.pipe';

const phone: ValidatorFn = (c) =>
  !c.value || normalizeEgyptianMobile(String(c.value)) ? null : { code: 'INVALID_PHONE' };
const link: ValidatorFn = (c) => {
  if (!c.value) return null;
  try {
    const url = new URL(String(c.value).trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? null : { code: 'INVALID_LINK' };
  } catch {
    return { code: 'INVALID_LINK' };
  }
};

/** Adds a branch, or edits one (M5.1). */
@Component({
  selector: 'app-branch-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    Alert,
    Autofocus,
    Button,
    FormField,
    GovernoratePipe,
  ],
  template: `
    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-4"
      [class.lx-shake]="state.shake()"
      novalidate
    >
      <div class="grid gap-4 sm:grid-cols-2">
        <app-field
          for="branch-name"
          [label]="'branches.form.name' | transloco"
          [hint]="'branches.form.nameHint' | transloco"
          [error]="state.field('name')"
        >
          <input
            appAutofocus
            id="branch-name"
            class="lx-input"
            formControlName="name"
            maxlength="60"
            [attr.aria-invalid]="!!state.field('name')"
          />
        </app-field>
        <app-field
          for="branch-governorate"
          [label]="'center.governorate' | transloco"
          [error]="state.field('governorate')"
        >
          <select
            id="branch-governorate"
            class="lx-input"
            formControlName="governorate"
            [attr.aria-invalid]="!!state.field('governorate')"
          >
            <option value="" disabled>{{ 'center.governoratePick' | transloco }}</option>
            @for (g of governorates; track g.code) {
              <option [value]="g.code">{{ g.code | lxGovernorate }}</option>
            }
          </select>
        </app-field>
        <app-field
          for="branch-area"
          [label]="'branches.form.area' | transloco"
          [optional]="true"
          [hint]="'branches.form.areaHint' | transloco"
          [error]="state.field('area')"
        >
          <input id="branch-area" class="lx-input" formControlName="area" maxlength="60" />
        </app-field>
        <app-field
          for="branch-phone"
          [label]="'branches.form.phone' | transloco"
          [optional]="true"
          [error]="state.field('phone')"
        >
          <input
            id="branch-phone"
            class="lx-input"
            formControlName="phone"
            inputmode="tel"
            dir="ltr"
            [attr.aria-invalid]="!!state.field('phone')"
          />
        </app-field>
        <app-field
          for="branch-address"
          class="sm:col-span-2"
          [label]="'branches.form.address' | transloco"
          [optional]="true"
          [error]="state.field('address')"
        >
          <input id="branch-address" class="lx-input" formControlName="address" maxlength="200" />
        </app-field>
        <app-field
          for="branch-map"
          class="sm:col-span-2"
          [label]="'branches.form.mapUrl' | transloco"
          [optional]="true"
          [hint]="'branches.form.mapUrlHint' | transloco"
          [error]="state.field('mapUrl')"
        >
          <input
            id="branch-map"
            class="lx-input"
            formControlName="mapUrl"
            dir="ltr"
            inputmode="url"
            [attr.aria-invalid]="!!state.field('mapUrl')"
          />
        </app-field>
      </div>

      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" size="sm" [loading]="state.busy()">
          {{ (branch() ? 'common.save' : 'branches.add') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class BranchForm implements OnInit {
  private readonly api = inject(BranchesApi);

  /** The branch being edited; none when adding one. */
  readonly branch = input<BranchDetail | null>(null);
  readonly saved = output<BranchDetail>();
  readonly canceled = output();

  protected readonly governorates = GOVERNORATES;
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [required, minLength(2)]],
    governorate: ['', [required]],
    area: [''],
    phone: ['', [phone]],
    address: [''],
    mapUrl: ['', [link]],
  });
  protected readonly state = new FormState(this.form);

  ngOnInit(): void {
    const b = this.branch();
    this.form.setValue({
      name: b?.name ?? '',
      governorate: b?.governorate ?? '',
      area: b?.area ?? '',
      phone: b?.phone ? b.phone.replace(/^\+20/, '0') : '',
      address: b?.address ?? '',
      mapUrl: b?.mapUrl ?? '',
    });
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    const body = {
      name: v.name.trim(),
      governorate: v.governorate as BranchDetail['governorate'],
      area: v.area,
      phone: v.phone,
      address: v.address,
      mapUrl: v.mapUrl.trim(),
    };
    const b = this.branch();
    let result: BranchDetail | undefined;
    const ok = await this.state.submit(async () => {
      result = b ? await this.api.update(b.id, body) : await this.api.create(body);
    });
    if (ok && result) this.saved.emit(result);
  }
}
