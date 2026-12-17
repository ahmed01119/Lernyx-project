import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Icon } from '../../shared/ui/icon';
import { EmptyState } from '../../shared/ui/states';

/**
 * Workspace console home. Round 6 cards (engagement, weekly bars, follow-up, ...) arrive with the
 * features that produce their data (D71); today it shows the real workspace and plan state.
 */
@Component({
  selector: 'app-workspace-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Icon, EmptyState],
  template: `
    @if (access(); as a) {
      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-center gap-x-7 gap-y-3">
          <h1 class="m-0 text-title font-semibold">{{ 'home.title' | transloco }}</h1>

          <div class="flex items-center gap-2.5">
            <span
              class="flex size-10 items-center justify-center rounded-full"
              [class]="
                planTone() === 'warn' ? 'bg-accent text-on-accent' : 'bg-card text-fg shadow-card'
              "
            >
              <app-icon name="shield" [size]="17" />
            </span>
            <span class="flex flex-col leading-tight">
              <span class="text-heading font-semibold">{{
                'home.subscription.' + a.subscription.state | transloco
              }}</span>
              @if (a.subscription.endsAt) {
                <span class="num text-caption text-muted">{{
                  'home.until' | transloco: { date: (a.subscription.endsAt | lxDate) }
                }}</span>
              }
            </span>
          </div>

          <div class="flex items-center gap-2.5">
            <span class="flex size-10 items-center justify-center rounded-full bg-card shadow-card">
              <app-icon name="user" [size]="17" />
            </span>
            <span class="flex flex-col leading-tight">
              <span class="text-heading font-semibold">{{
                (a.workspace.isOwner ? 'home.owner' : 'home.staff') | transloco
              }}</span>
              <span class="text-caption text-muted">{{ 'home.role' | transloco }}</span>
            </span>
          </div>
        </div>

        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="chart"
            [title]="'home.workspaceEmptyTitle' | transloco"
            [body]="'home.workspaceEmptyBody' | transloco"
          />
        </section>
      </div>
    }
  `,
})
export class WorkspaceHomePage {
  protected readonly access = inject(WorkspaceContext).access;
  /** Red only when the plan needs attention (R1). */
  protected readonly planTone = computed(() => {
    const state = this.access()?.subscription.state;
    return state === 'GRACE' || state === 'EXPIRED' || state === 'NONE' ? 'warn' : 'normal';
  });
}

/** Student home. Course progress cards arrive with enrolment (M2) and lessons (M1), D71. */
@Component({
  selector: 'app-student-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, EmptyState],
  template: `
    <div class="flex flex-col gap-5">
      <h1 class="m-0 text-title font-semibold">{{ 'home.title' | transloco }}</h1>
      <section class="rounded-card bg-card shadow-card">
        <app-empty-state
          icon="book"
          [title]="'home.studentEmptyTitle' | transloco"
          [body]="'home.studentEmptyBody' | transloco"
        />
      </section>
    </div>
  `,
})
export class StudentHomePage {}
