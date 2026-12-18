import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import type { TaxonomyItem, TaxonomyKind } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { AdminApi } from './admin.api';

const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;
const NAME_MAX = 80;
const WHOLE = /^\d+$/;

/**
 * Adds a system, stage, grade or subject (code, names, order), or edits one (names, order,
 * hidden). Items are hidden rather than deleted, so old courses and students keep them (R7).
 */
@Component({
  selector: 'app-taxonomy-item-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Autofocus, Button, FormField],
  template: `
    <form
      class="flex flex-col gap-4"
      (submit)="$event.preventDefault(); submit()"
      novalidate
      [attr.aria-label]="title() | transloco"
    >
      <div class="grid gap-4 sm:grid-cols-2">
        @if (!item()) {
          <app-field
            [for]="id('code')"
            [label]="'admin.taxonomy.form.code' | transloco"
            [hint]="'admin.taxonomy.form.codeHint' | transloco"
            [error]="err('code', codeError())"
          >
            <input
              #codeBox
              appAutofocus
              [id]="id('code')"
              class="lx-input num uppercase"
              dir="ltr"
              maxlength="40"
              autocomplete="off"
              [value]="code()"
              (input)="code.set(codeBox.value.toUpperCase())"
              [attr.aria-invalid]="!!err('code', codeError()) || null"
            />
          </app-field>
        }
        <app-field
          [for]="id('order')"
          [label]="'admin.taxonomy.form.sortOrder' | transloco"
          [hint]="'admin.taxonomy.form.sortOrderHint' | transloco"
          [error]="err('sortOrder', orderError())"
        >
          <input
            #orderBox
            [id]="id('order')"
            class="lx-input num"
            type="number"
            inputmode="numeric"
            min="0"
            max="1000"
            dir="ltr"
            [value]="sortOrder()"
            (input)="sortOrder.set(orderBox.value)"
            [attr.aria-invalid]="!!err('sortOrder', orderError()) || null"
          />
        </app-field>
        <app-field
          [for]="id('name-ar')"
          [label]="'admin.taxonomy.form.nameAr' | transloco"
          [error]="err('nameAr', nameAr().trim() ? false : 'REQUIRED')"
        >
          <input
            #nameArBox
            [appAutofocus]="!!item()"
            [id]="id('name-ar')"
            class="lx-input"
            dir="rtl"
            lang="ar"
            [attr.maxlength]="nameMax"
            [value]="nameAr()"
            (input)="nameAr.set(nameArBox.value)"
            [attr.aria-invalid]="!!err('nameAr', nameAr().trim() ? false : 'REQUIRED') || null"
          />
        </app-field>
        <app-field
          [for]="id('name-en')"
          [label]="'admin.taxonomy.form.nameEn' | transloco"
          [error]="err('nameEn', nameEn().trim() ? false : 'REQUIRED')"
        >
          <input
            #nameEnBox
            [id]="id('name-en')"
            class="lx-input"
            dir="ltr"
            lang="en"
            [attr.maxlength]="nameMax"
            [value]="nameEn()"
            (input)="nameEn.set(nameEnBox.value)"
            [attr.aria-invalid]="!!err('nameEn', nameEn().trim() ? false : 'REQUIRED') || null"
          />
        </app-field>
      </div>

      @if (item()) {
        <div class="flex items-start gap-2.5 text-caption">
          <input
            #activeBox
            [id]="id('active')"
            type="checkbox"
            class="lx-checkbox mt-px"
            [checked]="isActive()"
            (change)="isActive.set(activeBox.checked)"
          />
          <label [for]="id('active')" class="flex cursor-pointer flex-col gap-0.5">
            <span class="font-medium">{{ 'admin.taxonomy.form.isActive' | transloco }}</span>
            <span class="text-muted">{{ 'admin.taxonomy.form.isActiveHint' | transloco }}</span>
          </label>
        </div>
      }

      @if (error(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" size="sm" [loading]="busy()">
          {{ (item() ? 'common.save' : 'admin.taxonomy.form.add') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class TaxonomyItemForm implements OnInit {
  private readonly api = inject(AdminApi);

  readonly kind = input.required<TaxonomyKind>();
  /** The item being edited; none when adding. */
  readonly item = input<TaxonomyItem | null>(null);
  /** The system of a new stage, or the stage of a new grade. */
  readonly parentId = input<string | undefined>(undefined);
  /** Form title key, also its accessible name. */
  readonly title = input.required<string>();
  readonly saved = output();
  readonly canceled = output();

  protected readonly nameMax = NAME_MAX;
  protected readonly code = signal('');
  protected readonly nameAr = signal('');
  protected readonly nameEn = signal('');
  protected readonly sortOrder = signal('0');
  protected readonly isActive = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly tried = signal(false);
  private readonly serverErrors = signal<{ field: string; code: string }[]>([]);
  /** Several forms can be open on the page; ids stay unique. */
  private readonly uid = Math.random().toString(36).slice(2, 8);

  ngOnInit(): void {
    const item = this.item();
    if (!item) return;
    this.nameAr.set(item.nameAr);
    this.nameEn.set(item.nameEn);
    this.sortOrder.set(String(item.sortOrder));
    this.isActive.set(item.isActive);
  }

  protected id(name: string): string {
    return `tx-${this.uid}-${name}`;
  }

  protected codeError(): string | false {
    if (this.code().trim() === '') return 'REQUIRED';
    return CODE.test(this.code()) ? false : 'INVALID';
  }

  protected orderError(): string | false {
    const t = this.sortOrder().trim();
    if (t === '') return 'REQUIRED';
    return WHOLE.test(t) && Number(t) <= 1000 ? false : 'INVALID';
  }

  /** The API's code for a field, else the client check's once a save was tried. */
  protected err(field: string, local: string | false): string | null {
    const server = this.serverErrors().find((e) => e.field === field)?.code;
    // The generic TAKEN text speaks of accounts.
    if (server) return field === 'code' && server === 'TAKEN' ? 'CODE_TAKEN' : server;
    return this.tried() && local ? local : null;
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    this.tried.set(true);
    this.serverErrors.set([]);
    this.error.set(null);
    const item = this.item();
    if (
      (!item && this.codeError()) ||
      this.orderError() ||
      !this.nameAr().trim() ||
      !this.nameEn().trim()
    ) {
      return;
    }
    this.busy.set(true);
    try {
      const common = {
        nameAr: this.nameAr().trim(),
        nameEn: this.nameEn().trim(),
        sortOrder: Number(this.sortOrder()),
      };
      if (item) {
        await this.api.updateTaxonomyItem(this.kind(), item.id, {
          ...common,
          isActive: this.isActive(),
        });
      } else {
        const parentId = this.parentId();
        await this.api.createTaxonomyItem(this.kind(), {
          ...common,
          code: this.code(),
          ...(parentId ? { parentId } : {}),
        });
      }
      this.saved.emit();
    } catch (e) {
      const error = toApiError(e);
      this.serverErrors.set(error.fieldErrors);
      this.error.set(error.fieldErrors.length ? null : error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
