import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { CenterTeacher, CourseDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { TeachersApi } from './teachers.api';

/**
 * The teachers of a center's course (M5.2, R3). The center's staff link them; a teacher sees the
 * list but cannot change it, so nobody hands a course to themselves.
 */
@Component({
  selector: 'app-course-teachers',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon],
  template: `
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-course-teachers>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'courseTeachers.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'courseTeachers.hint' | transloco }}</p>
        </div>
        @if (canManage() && !editing()) {
          <button appButton type="button" variant="outline" size="sm" (click)="start()">
            <app-icon name="pencil" [size]="15" />{{ 'courseTeachers.edit' | transloco }}
          </button>
        }
      </div>

      @if (editing()) {
        @if (options() === null) {
          <span class="text-caption text-muted">{{ 'common.loading' | transloco }}</span>
        } @else if (options()!.length) {
          <div class="flex flex-wrap gap-1.5">
            @for (t of options(); track t.userId) {
              <button
                type="button"
                class="rounded-full border-0 px-3 py-1.5 text-caption transition-colors duration-150"
                [class]="
                  chosen().includes(t.userId!)
                    ? 'bg-ink font-medium text-on-ink'
                    : 'bg-row text-fg hover:bg-track'
                "
                [attr.aria-pressed]="chosen().includes(t.userId!)"
                [attr.data-pick-teacher]="t.email"
                (click)="toggle(t.userId!)"
              >
                <bdi>{{ t.fullName }}</bdi>
              </button>
            }
          </div>
        } @else {
          <p class="m-0 text-caption text-muted">{{ 'courseTeachers.none' | transloco }}</p>
        }
        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }
        <div class="flex flex-wrap gap-2">
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            [loading]="busy()"
            (click)="save()"
          >
            {{ 'common.save' | transloco }}
          </button>
          <button appButton type="button" variant="ghost" size="sm" (click)="editing.set(false)">
            {{ 'common.cancel' | transloco }}
          </button>
        </div>
      } @else if (course().teachers.length) {
        <ul class="m-0 flex list-none flex-wrap gap-2 p-0">
          @for (t of course().teachers; track t.userId) {
            <li class="flex items-center gap-2 rounded-full bg-row py-1 ps-1 pe-3">
              <span
                class="flex size-7 items-center justify-center rounded-full bg-ink text-tag font-semibold text-on-ink"
                aria-hidden="true"
                >{{ t.fullName.trim().charAt(0) }}</span
              >
              <bdi class="text-caption">{{ t.fullName }}</bdi>
            </li>
          }
        </ul>
      } @else {
        <p class="m-0 text-caption text-muted">{{ 'courseTeachers.empty' | transloco }}</p>
      }
    </section>
  `,
})
export class CourseTeachers {
  private readonly api = inject(TeachersApi);
  private readonly workspace = inject(WorkspaceContext);

  readonly course = input.required<CourseDetail>();
  readonly changed = output<CourseDetail>();

  protected readonly editing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly options = signal<CenterTeacher[] | null>(null);
  protected readonly chosen = signal<string[]>([]);

  protected readonly canManage = computed(() => {
    const access = this.workspace.access();
    return (
      !!access &&
      !access.isTeacher &&
      this.workspace.can('content.course.edit') &&
      this.workspace.can('centers.teacher.manage')
    );
  });

  protected async start(): Promise<void> {
    this.editing.set(true);
    this.error.set(null);
    this.chosen.set(this.course().teachers.map((t) => t.userId));
    this.options.set(null);
    try {
      const list = await this.api.list();
      const linked = new Set(this.chosen());
      // Active teachers, and any already linked who was suspended since (they may stay).
      this.options.set(
        list.teachers.filter((t) => t.userId && (t.status === 'ACTIVE' || linked.has(t.userId))),
      );
    } catch (e) {
      this.options.set([]);
      this.error.set(toApiError(e).messageKey);
    }
  }

  protected toggle(userId: string): void {
    this.chosen.update((c) =>
      c.includes(userId) ? c.filter((u) => u !== userId) : [...c, userId],
    );
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed.emit(await this.api.setCourseTeachers(this.course().id, this.chosen()));
      this.editing.set(false);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
