import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import type { DeviceSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState } from '../../shared/ui/states';

/**
 * The devices registered on an account. The owner of the account only reads the list (D63); the
 * teacher's team and the Super Admin pass `remove` to take a device off it (D20).
 */
@Component({
  selector: 'app-device-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Autofocus, Button, Icon, EmptyState],
  host: { class: 'flex flex-col gap-3' },
  template: `
    @for (d of devices(); track d.id) {
      <div
        class="flex flex-wrap items-center gap-3 rounded-row border px-3.5 py-3"
        [class]="d.current ? 'border-ink bg-card' : 'border-transparent bg-row'"
      >
        <span
          class="flex size-9 flex-none items-center justify-center rounded-full"
          [class]="d.current ? 'bg-ink text-on-ink' : 'bg-card text-fg'"
        >
          <app-icon [name]="d.platform === 'WEB' ? 'monitor' : 'phone'" [size]="16" />
        </span>
        <span class="flex min-w-0 flex-[1_1_160px] flex-col leading-snug">
          <bdi dir="ltr" class="max-w-full self-start truncate font-medium">{{ d.label }}</bdi>
          <span class="num text-caption text-muted">
            {{ 'account.platform.' + d.platform | transloco }} ·
            {{ 'account.lastSeen' | transloco: { date: (d.lastSeenAt | lxDate: moment) } }}
          </span>
        </span>
        @if (d.current) {
          <span
            class="flex h-6 items-center rounded-full bg-positive-soft px-2.5 text-tag text-positive"
          >
            {{ 'account.current' | transloco }}
          </span>
        }
        @if (remove()) {
          @if (asking() === d.id) {
            <div class="flex w-full flex-col gap-2">
              <p class="m-0 text-caption text-muted">{{ 'deviceList.ask' | transloco }}</p>
              @if (error(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
              <div class="flex flex-wrap gap-2">
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="confirm(d)"
                >
                  {{ 'deviceList.confirm' | transloco }}
                </button>
                <button
                  appButton
                  appAutofocus
                  type="button"
                  variant="ghost"
                  size="sm"
                  [disabled]="busy()"
                  (click)="ask(null)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            </div>
          } @else {
            <button
              appButton
              type="button"
              variant="outline"
              size="sm"
              [disabled]="busy()"
              [attr.aria-label]="'deviceList.removeNamed' | transloco: { device: d.label }"
              (click)="ask(d.id)"
            >
              {{ 'deviceList.remove' | transloco }}
            </button>
          }
        }
      </div>
    } @empty {
      <app-empty-state icon="monitor" [title]="'deviceList.none' | transloco" />
    }
  `,
})
export class DeviceList {
  readonly devices = input.required<DeviceSummary[]>();
  /** Takes the device off the account; without it the list is only read. */
  readonly remove = input<((deviceId: string) => Promise<void>) | null>(null);
  /** The id of a device that is no longer on the account. */
  readonly removed = output<string>();

  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly asking = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected ask(id: string | null): void {
    this.asking.set(id);
    this.error.set(null);
  }

  protected async confirm(device: DeviceSummary): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.remove()!(device.id);
      this.done(device);
    } catch (e) {
      const error = toApiError(e);
      // Someone else removed it a moment ago.
      if (error.code === 'DEVICE_NOT_FOUND') this.done(device);
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  private done(device: DeviceSummary): void {
    this.ask(null);
    this.removed.emit(device.id);
  }
}
