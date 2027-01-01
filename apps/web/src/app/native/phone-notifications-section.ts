import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../core/api/api-error';
import { Alert } from '../shared/ui/alert';
import { Button } from '../shared/ui/button';
import { PhoneNotifications } from './phone-notifications';

/** In the app's account page: notifications on this phone, on or off (M11.3). */
@Component({
  selector: 'app-phone-notifications',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  template: `
    @if (phone.state() !== 'none') {
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <div class="flex flex-col">
          <h2 class="m-0 text-heading font-semibold">{{ 'app.push.title' | transloco }}</h2>
          <span class="text-caption text-muted">{{ 'app.push.' + phone.state() | transloco }}</span>
        </div>
        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }
        @if (phone.state() !== 'blocked') {
          <button
            appButton
            type="button"
            size="sm"
            class="self-start"
            [variant]="phone.state() === 'on' ? 'outline' : 'ink'"
            [loading]="busy()"
            (click)="toggle()"
          >
            {{ (phone.state() === 'on' ? 'app.push.turnOff' : 'app.push.turnOn') | transloco }}
          </button>
        }
      </section>
    }
  `,
})
export class PhoneNotificationsSection {
  protected readonly phone = inject(PhoneNotifications);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // The phone's settings may have changed since the app was opened.
    void this.phone.refresh();
  }

  protected async toggle(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await (this.phone.state() === 'on' ? this.phone.turnOff() : this.phone.turnOn());
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
