import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import type { RoleSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { permissionKey } from './permission-labels';
import { RoleNamePipe } from './permission-picker';
import { RoleEditor } from './role-editor';
import { TeamApi } from './team.api';

/** The workspace's roles: the presets and the owner's own (D66). */
@Component({
  selector: 'app-team-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Alert, Button, Icon, RoleNamePipe, RoleEditor],
  template: `
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="m-0 max-w-2xl text-caption text-muted">{{ 'team.roles.hint' | transloco }}</p>
        @if (canManage() && editing() === null) {
          <button appButton type="button" variant="outline" size="sm" (click)="open('new')">
            <app-icon name="plus" [size]="16" />{{ 'team.roles.new' | transloco }}
          </button>
        }
      </div>

      @if (editing() === 'new') {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'team.roles.new' | transloco }}</h2>
          <app-role-editor
            [groups]="groups()"
            [held]="held()"
            (saved)="done()"
            (cancelled)="editing.set(null)"
          />
        </section>
      }

      <ul class="m-0 grid list-none gap-3 p-0 lg:grid-cols-2">
        @for (r of roles(); track r.id) {
          <li
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
            [class.lg:col-span-2]="editing() === r.id || shown() === r.id"
          >
            <div class="flex flex-wrap items-start gap-3">
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-body font-semibold">{{ r | lxRole }}</span>
                @if (r.description) {
                  <span class="text-caption text-muted">{{ r.description }}</span>
                } @else if (r.presetKey) {
                  <span class="text-caption text-muted">{{
                    'team.presetHint.' + r.presetKey | transloco
                  }}</span>
                }
              </div>
              <span class="num flex flex-col items-end text-tag text-muted">
                <span>{{ r.memberCount | lxCount: 'team.roles.members' }}</span>
                <span>{{ r.permissions.length | lxCount: 'team.permCount' }}</span>
              </span>
            </div>

            @if (editing() === r.id) {
              <div class="border-t border-line pt-4">
                <app-role-editor
                  [role]="r"
                  [groups]="groups()"
                  [held]="held()"
                  (saved)="done()"
                  (cancelled)="editing.set(null)"
                />
              </div>
            } @else {
              @if (shown() === r.id) {
                <ul class="m-0 flex list-none flex-wrap gap-1.5 p-0">
                  @for (p of r.permissions; track p) {
                    <li class="rounded-full bg-row px-2.5 py-1 text-tag">
                      {{ permissionKey(p) | transloco }}
                    </li>
                  }
                </ul>
              }
              <div class="flex flex-wrap items-center gap-2">
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [attr.aria-expanded]="shown() === r.id"
                  (click)="shown.set(shown() === r.id ? null : r.id)"
                >
                  {{ (shown() === r.id ? 'team.roles.hide' : 'team.roles.show') | transloco }}
                </button>
                @if (canManage() && holdsAll(r)) {
                  <button appButton type="button" variant="outline" size="sm" (click)="open(r.id)">
                    <app-icon name="pencil" [size]="15" />{{ 'team.roles.edit' | transloco }}
                  </button>
                  @if (deleting() === r.id) {
                    <span
                      class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft py-1.5 ps-3 pe-1.5"
                    >
                      <span class="num text-caption text-accent-text">{{
                        r.memberCount
                          ? (r.memberCount | lxCount: 'team.roles.deleteConfirmMembers')
                          : ('team.roles.deleteConfirm' | transloco)
                      }}</span>
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="busy()"
                        (click)="remove(r)"
                      >
                        {{ 'team.roles.delete' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="deleting.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </span>
                  } @else {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="deleting.set(r.id)"
                    >
                      <app-icon name="trash" [size]="15" />{{ 'team.roles.delete' | transloco }}
                    </button>
                  }
                }
              </div>
              @if (error()?.id === r.id) {
                <app-alert>{{ error()!.key | transloco }}</app-alert>
              }
            }
          </li>
        }
      </ul>
    </div>
  `,
})
export class TeamRoles {
  private readonly api = inject(TeamApi);

  readonly roles = input.required<RoleSummary[]>();
  readonly groups = input.required<Record<string, readonly string[]>>();
  readonly held = input.required<ReadonlySet<string>>();
  readonly canManage = input(false);
  readonly changed = output();

  protected readonly permissionKey = permissionKey;
  protected readonly editing = signal<string | null>(null);
  protected readonly shown = signal<string | null>(null);
  protected readonly deleting = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<{ id: string; key: string } | null>(null);

  /** A role can be changed only by someone holding all it gives (D66). */
  protected holdsAll(r: RoleSummary): boolean {
    return r.permissions.every((p) => this.held().has(p));
  }

  protected open(id: string): void {
    this.deleting.set(null);
    this.error.set(null);
    this.editing.set(id);
  }

  protected done(): void {
    this.editing.set(null);
    this.changed.emit();
  }

  protected async remove(r: RoleSummary): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.deleteRole(r.id);
      this.deleting.set(null);
      this.changed.emit();
    } catch (e) {
      this.error.set({ id: r.id, key: toApiError(e).messageKey });
    } finally {
      this.busy.set(false);
    }
  }
}
