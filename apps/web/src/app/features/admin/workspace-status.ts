import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { WorkspaceStatus } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

/** A workspace's state as a small tag. Red marks what waits for the admin (R1). */
@Component({
  selector: 'app-workspace-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <span
      class="inline-block rounded-full px-2.5 py-0.5 text-tag font-medium whitespace-nowrap"
      [class]="tone[status()]"
      >{{ 'admin.status.' + status() | transloco }}</span
    >
  `,
})
export class WorkspaceStatusTag {
  readonly status = input.required<WorkspaceStatus>();
  protected readonly tone: Record<WorkspaceStatus, string> = {
    PENDING_APPROVAL: 'bg-accent-soft text-accent-text',
    ACTIVE: 'bg-positive-soft text-positive',
    SUSPENDED: 'bg-ink text-on-ink',
    REJECTED: 'bg-row text-muted',
  };
}
