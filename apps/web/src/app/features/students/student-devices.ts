import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { type DeviceSummary, STUDENT_DEVICES } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { DeviceList } from '../account/device-list';
import { StudentPageApi } from './student-page.api';

/**
 * The student's devices, for the team (D20): a student whose devices are full asks here to have an
 * old one removed. Needs `students.device.view`; removing needs `students.device.remove`.
 */
@Component({
  selector: 'app-student-devices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DeviceList, ErrorState, SkeletonRows],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col gap-0.5">
      <h2 class="m-0 text-heading font-semibold">{{ 'studentPage.devices.title' | transloco }}</h2>
      <span class="text-tag text-muted">{{ 'studentPage.devices.hint' | transloco: { max } }}</span>
    </div>
    @if (error(); as e) {
      <app-error-state [messageKey]="e" (retry)="load()" />
    } @else if (devices(); as list) {
      <app-device-list
        [devices]="list"
        [remove]="canRemove() ? remove : null"
        (removed)="drop($event)"
      />
    } @else {
      <app-skeleton-rows [rows]="2" />
    }
  `,
})
export class StudentDevices implements OnInit {
  private readonly api = inject(StudentPageApi);

  readonly studentId = input.required<string>();
  readonly canRemove = input(false);

  protected readonly max = STUDENT_DEVICES;
  protected readonly devices = signal<DeviceSummary[] | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly remove = (deviceId: string): Promise<void> =>
    this.api.removeDevice(this.studentId(), deviceId);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.devices.set(await this.api.devices(this.studentId()));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    }
  }

  protected drop(id: string): void {
    this.devices.update((list) => list?.filter((d) => d.id !== id) ?? null);
  }
}
