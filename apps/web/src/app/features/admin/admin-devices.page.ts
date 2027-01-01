import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { type AdminAccount, STUDENT_DEVICES } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { DeviceList } from '../account/device-list';
import { FormState, identifier, required } from '../auth/form-helpers';
import { AdminApi } from './admin.api';

/** The Super Admin finds an account by its email or number and removes a device from it (D20). */
@Component({
  selector: 'app-admin-devices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, DeviceList],
  template: `
    <div class="flex max-w-2xl flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.devices.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">
          {{ 'admin.devices.subtitle' | transloco: { max } }}
        </p>
      </div>

      <form
        [formGroup]="form"
        (ngSubmit)="find()"
        class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
        [class.lx-shake]="state.shake()"
        novalidate
      >
        @if (state.error(); as error) {
          <app-alert>{{ error.messageKey | transloco }}</app-alert>
        }
        <app-field
          for="account-identifier"
          [label]="'admin.devices.identifier' | transloco"
          [error]="state.field('identifier')"
        >
          <input
            class="lx-input"
            id="account-identifier"
            dir="ltr"
            autocomplete="off"
            formControlName="identifier"
            [attr.aria-invalid]="!!state.field('identifier')"
          />
        </app-field>
        <div>
          <button appButton type="submit" variant="ink" [loading]="state.busy()">
            {{ 'admin.devices.find' | transloco }}
          </button>
        </div>
      </form>

      @if (account(); as a) {
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <div class="flex min-w-0 flex-col gap-0.5">
            <h2 class="m-0 text-heading font-semibold break-words">
              <bdi>{{ a.fullName }}</bdi>
            </h2>
            <span class="flex flex-wrap gap-x-3 text-caption text-muted">
              @if (a.email) {
                <bdi dir="ltr" class="break-all">{{ a.email }}</bdi>
              }
              @if (a.phone) {
                <bdi dir="ltr" class="num">{{ a.phone }}</bdi>
              }
            </span>
          </div>
          <app-device-list [devices]="a.devices" [remove]="remove" (removed)="drop($event)" />
        </section>
      }
    </div>
  `,
})
export class AdminDevicesPage {
  private readonly api = inject(AdminApi);

  protected readonly max = STUDENT_DEVICES;
  protected readonly form = inject(NonNullableFormBuilder).group({
    identifier: ['', [required, identifier]],
  });
  protected readonly state = new FormState(this.form);
  protected readonly account = signal<AdminAccount | null>(null);

  protected readonly remove = (deviceId: string): Promise<void> =>
    this.api.removeDevice(this.account()!.id, deviceId);

  protected async find(): Promise<void> {
    this.account.set(null);
    await this.state.submit(async () => {
      this.account.set(await this.api.findAccount(this.form.getRawValue().identifier.trim()));
    });
  }

  protected drop(id: string): void {
    this.account.update((a) => a && { ...a, devices: a.devices.filter((d) => d.id !== id) });
  }
}
