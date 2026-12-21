import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidatorFn,
} from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  normalizeTransferAccount,
  TRANSFER_ACCOUNTS_MAX,
  TRANSFER_HOLDER_MAX,
  TRANSFER_METHODS,
  type TransferAccount,
  type TransferMethod,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FormState, required } from '../auth/form-helpers';
import { ReceiptsApi } from './receipts.api';

const accountNumber: ValidatorFn = (c) => {
  const method = c.parent?.get('method')?.value as TransferMethod | undefined;
  if (!c.value || !method) return null;
  return normalizeTransferAccount(method, String(c.value)) ? null : { code: 'INVALID_ACCOUNT' };
};

/**
 * Where students send money (M2.3), for the workspace's owner only. A closed account keeps its
 * place in the list: receipts already sent to it are still reviewed.
 */
@Component({
  selector: 'app-transfer-accounts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-[720px] flex-col gap-5">
      <a
        routerLink=".."
        [relativeTo]="route"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'receipts.title' | transloco
        }}
      </a>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'receipts.accounts.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'receipts.accounts.subtitle' | transloco }}</p>
        </div>
        @if (accounts()?.length && !editing() && accounts()!.length < max) {
          <button appButton type="button" variant="accent" (click)="edit(null)">
            <app-icon name="plus" [size]="18" />{{ 'receipts.accounts.add' | transloco }}
          </button>
        }
      </div>

      @if (editing(); as e) {
        <section class="rounded-card bg-card p-5 shadow-card sm:p-6">
          <form
            [formGroup]="form"
            (ngSubmit)="save()"
            class="flex flex-col gap-4"
            [class.lx-shake]="state.shake()"
            novalidate
          >
            <h2 class="m-0 text-heading font-semibold">
              {{ (e.account ? 'receipts.accounts.edit' : 'receipts.accounts.add') | transloco }}
            </h2>
            @if (state.error(); as error) {
              <app-alert>{{ error.messageKey | transloco }}</app-alert>
            }
            <app-segmented
              [options]="methods()"
              [value]="method()"
              [label]="'receipts.accounts.method' | transloco"
              (valueChange)="setMethod($event)"
            />
            <app-field
              for="transfer-account"
              [label]="'receipts.accounts.number.' + method() | transloco"
              [hint]="'receipts.accounts.numberHint.' + method() | transloco"
              [error]="state.field('account')"
            >
              <input
                class="lx-input num"
                id="transfer-account"
                formControlName="account"
                dir="ltr"
                autocomplete="off"
                spellcheck="false"
                maxlength="80"
                [attr.aria-invalid]="!!state.field('account')"
              />
            </app-field>
            <app-field
              for="transfer-holder"
              [label]="'receipts.accounts.holder' | transloco"
              [hint]="'receipts.accounts.holderHint' | transloco"
              [error]="state.field('holderName')"
            >
              <input
                class="lx-input"
                id="transfer-holder"
                formControlName="holderName"
                autocomplete="off"
                [maxlength]="holderMax"
                [attr.aria-invalid]="!!state.field('holderName')"
              />
            </app-field>
            <div class="flex flex-wrap gap-2">
              <button appButton type="submit" variant="accent" [loading]="state.busy()">
                {{ 'common.save' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" (click)="editing.set(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </form>
        </section>
      }

      @if (toggleError(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (accounts(); as list) {
        @if (list.length) {
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            @for (a of list; track a.id) {
              <li
                class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-card p-5 shadow-card"
              >
                <span
                  class="flex size-11 flex-none items-center justify-center rounded-full"
                  [class]="a.active ? 'bg-ink text-on-ink' : 'bg-row text-muted'"
                >
                  <app-icon [name]="a.method === 'INSTAPAY' ? 'wallet' : 'phone'" [size]="19" />
                </span>
                <span class="flex min-w-48 flex-1 flex-col" [class.text-muted]="!a.active">
                  <span class="text-tag text-muted">{{
                    'payments.method.' + a.method | transloco
                  }}</span>
                  <span class="num text-heading font-semibold break-all"
                    ><bdi>{{ a.account }}</bdi></span
                  >
                  <span class="text-caption"
                    ><bdi>{{ a.holderName }}</bdi></span
                  >
                </span>
                @if (!a.active) {
                  <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium text-muted">{{
                    'receipts.accounts.closed' | transloco
                  }}</span>
                }
                <span class="flex gap-2">
                  <button appButton type="button" variant="ghost" size="sm" (click)="edit(a)">
                    {{ 'pricing.edit' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    [loading]="toggling() === a.id"
                    (click)="toggle(a)"
                  >
                    {{
                      (a.active ? 'receipts.accounts.close' : 'receipts.accounts.open') | transloco
                    }}
                  </button>
                </span>
              </li>
            }
          </ul>
          <p class="m-0 text-caption text-muted">{{ 'receipts.accounts.note' | transloco }}</p>
        } @else if (!editing()) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="wallet"
              [title]="'receipts.accounts.emptyTitle' | transloco"
              [body]="'receipts.accounts.emptyBody' | transloco"
            >
              <button appButton type="button" variant="accent" class="mt-2" (click)="edit(null)">
                <app-icon name="plus" [size]="18" />{{ 'receipts.accounts.add' | transloco }}
              </button>
            </app-empty-state>
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="2" />
        </section>
      }
    </div>
  `,
})
export class TransferAccountsPage {
  private readonly api = inject(ReceiptsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly route = inject(ActivatedRoute);

  protected readonly max = TRANSFER_ACCOUNTS_MAX;
  protected readonly holderMax = TRANSFER_HOLDER_MAX;
  protected readonly accounts = signal<TransferAccount[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly toggleError = signal<string | null>(null);
  protected readonly toggling = signal<string | null>(null);
  /** The open form: a new account (`account` null) or one being changed. */
  protected readonly editing = signal<{ account: TransferAccount | null } | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    method: new FormControl<TransferMethod>('INSTAPAY', { nonNullable: true }),
    account: ['', [required, accountNumber]],
    holderName: ['', required],
  });
  protected readonly state = new FormState(this.form);
  protected readonly method = signal<TransferMethod>('INSTAPAY');
  protected readonly methods = computed<SegmentOption<TransferMethod>[]>(() => {
    this.language.lang();
    return TRANSFER_METHODS.map((value) => ({
      value,
      label: this.transloco.translate(`payments.method.${value}`),
    }));
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.accounts.set(await this.api.accounts());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected edit(account: TransferAccount | null): void {
    this.state.error.set(null);
    this.form.reset({
      method: account?.method ?? 'INSTAPAY',
      account: account?.account ?? '',
      holderName: account?.holderName ?? '',
    });
    this.method.set(account?.method ?? 'INSTAPAY');
    this.editing.set({ account });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  protected setMethod(method: TransferMethod): void {
    this.method.set(method);
    this.form.controls.method.setValue(method);
    this.form.controls.account.updateValueAndValidity();
  }

  protected async save(): Promise<void> {
    const account = this.editing()?.account;
    const ok = await this.state.submit(() => {
      const input = this.form.getRawValue();
      return account
        ? this.api.saveAccount(account.id, {
            ...input,
            active: account.active,
            version: account.version,
          })
        : this.api.addAccount(input);
    });
    if (!ok) return;
    this.editing.set(null);
    await this.load();
  }

  protected async toggle(a: TransferAccount): Promise<void> {
    this.toggling.set(a.id);
    this.toggleError.set(null);
    try {
      const { method, account, holderName, version } = a;
      await this.api.saveAccount(a.id, { method, account, holderName, version, active: !a.active });
    } catch (e) {
      this.toggleError.set(toApiError(e).messageKey);
    }
    await this.load();
    this.toggling.set(null);
  }
}
