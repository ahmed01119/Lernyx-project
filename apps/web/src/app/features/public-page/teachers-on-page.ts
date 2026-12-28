import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import type { PublicTeacherSetting } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { SkeletonRows } from '../../shared/ui/states';
import { PublicPageApi } from './public-page.api';

/**
 * A center's teachers on its public page (M5.4a): their order, and which are hidden. A hidden
 * teacher's groups and links to courses do not show either. Saved together with one button.
 */
@Component({
  selector: 'app-teachers-on-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon, SkeletonRows],
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card" data-teachers-on-page>
      <div class="flex flex-col gap-1">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'publicPage.teachers.title' | transloco }}
        </h2>
        <p class="m-0 text-caption text-muted">{{ 'publicPage.teachers.body' | transloco }}</p>
      </div>
      @if (loading()) {
        <app-skeleton-rows [rows]="3" />
      } @else if (!rows().length) {
        <p class="m-0 text-caption text-muted">{{ 'publicPage.teachers.none' | transloco }}</p>
      } @else {
        <ol class="m-0 flex list-none flex-col gap-2 p-0">
          @for (t of rows(); track t.id; let i = $index, last = $last) {
            <li
              class="flex items-center gap-3 rounded-row border border-line px-3 py-2"
              [class.opacity-60]="t.hidden"
              data-page-teacher
            >
              <span class="num w-5 text-center text-caption text-muted">{{ i + 1 }}</span>
              <bdi class="min-w-0 flex-1 truncate text-body font-medium">{{ t.fullName }}</bdi>
              <label class="flex items-center gap-1.5 text-caption text-muted">
                <input
                  type="checkbox"
                  class="lx-checkbox"
                  [checked]="!t.hidden"
                  (change)="toggle(i)"
                  data-page-teacher-shown
                />
                {{ 'publicPage.teachers.shown' | transloco }}
              </label>
              <span class="flex gap-0.5">
                <button
                  type="button"
                  appButton
                  variant="ghost"
                  size="sm"
                  [disabled]="i === 0"
                  (click)="move(i, -1)"
                  [attr.aria-label]="'publicPage.teachers.up' | transloco"
                  data-page-teacher-up
                >
                  <app-icon name="chevron-up" [size]="16" />
                </button>
                <button
                  type="button"
                  appButton
                  variant="ghost"
                  size="sm"
                  [disabled]="last"
                  (click)="move(i, 1)"
                  [attr.aria-label]="'publicPage.teachers.down' | transloco"
                >
                  <app-icon name="chevron-down" [size]="16" />
                </button>
              </span>
            </li>
          }
        </ol>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        <div>
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            [loading]="busy()"
            [done]="saved()"
            [disabled]="!dirty()"
            (click)="save()"
            data-save-page-teachers
          >
            {{ 'common.save' | transloco }}
          </button>
        </div>
      }
    </section>
  `,
})
export class TeachersOnPage implements OnInit {
  private readonly api = inject(PublicPageApi);

  protected readonly rows = signal<PublicTeacherSetting[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly dirty = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.rows.set(await this.api.teachers());
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected move(index: number, by: -1 | 1): void {
    const rows = [...this.rows()];
    [rows[index], rows[index + by]] = [rows[index + by], rows[index]];
    this.rows.set(rows);
    this.changed();
  }

  protected toggle(index: number): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, hidden: !r.hidden } : r)));
    this.changed();
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const rows = this.rows();
      this.rows.set(
        await this.api.saveTeachers({
          order: rows.map((r) => r.id),
          hidden: rows.filter((r) => r.hidden).map((r) => r.id),
        }),
      );
      this.dirty.set(false);
      this.saved.set(true);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  private changed(): void {
    this.dirty.set(true);
    this.saved.set(false);
  }
}
