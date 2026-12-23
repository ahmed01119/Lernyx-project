import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import type { RoleSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import type { AccessInput } from './team.api';
import { PermissionPicker, RoleNamePipe } from './permission-picker';

export interface AccessFormValue extends AccessInput {
  email: string;
}

/**
 * Roles and extra permissions of an invitation or a member (D66). A role holding something the
 * acting member does not hold cannot be given, so it is shown but cannot be ticked.
 */
@Component({
  selector: 'app-access-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Alert, Button, PermissionPicker, RoleNamePipe],
  template: `
    <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); send()">
      @if (withEmail()) {
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'team.invite.email' | transloco }}</span>
          <input
            type="email"
            dir="ltr"
            class="lx-input h-11"
            autocomplete="off"
            required
            [value]="email()"
            (input)="email.set($any($event.target).value)"
          />
          <span class="text-tag text-muted">{{ 'team.invite.emailHint' | transloco }}</span>
        </label>
      }

      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-caption font-medium">
          {{ 'team.access.roles' | transloco }}
        </legend>
        <div class="grid gap-2 sm:grid-cols-2">
          @for (r of roles(); track r.id) {
            <label
              class="flex items-start gap-2.5 rounded-row bg-row px-3 py-2.5"
              [class]="grantable(r) ? 'cursor-pointer' : 'opacity-60'"
            >
              <input
                type="checkbox"
                class="mt-1 size-4 accent-[var(--color-ink)]"
                [checked]="roleIds().includes(r.id)"
                [disabled]="!grantable(r)"
                (change)="toggleRole(r.id, $any($event.target).checked)"
              />
              <span class="flex min-w-0 flex-col">
                <span class="text-body font-medium">{{ r | lxRole }}</span>
                <span class="num text-tag text-muted">
                  {{ r.permissions.length | lxCount: 'team.permCount' }}
                  @if (!grantable(r)) {
                    · {{ 'team.access.notHeld' | transloco }}
                  }
                </span>
              </span>
            </label>
          }
        </div>
      </fieldset>

      <details class="group" [open]="extra().length > 0">
        <summary class="cursor-pointer text-caption font-medium select-none">
          {{ 'team.access.extra' | transloco }}
          @if (extra().length) {
            <span class="num text-muted">({{ extra().length }})</span>
          }
        </summary>
        <p class="mt-1 mb-3 text-tag text-muted">{{ 'team.access.extraHint' | transloco }}</p>
        <app-permission-picker
          [groups]="groups()"
          [held]="held()"
          [locked]="fromRoles()"
          [lockedLabel]="'team.access.fromRole' | transloco"
          [(value)]="extra"
        />
      </details>

      <p class="num m-0 text-caption text-muted">
        {{ total() | lxCount: 'team.access.total' }}
      </p>

      @if (error(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="busy()" [disabled]="!valid()">
          {{ submitLabel() }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class AccessForm {
  readonly roles = input.required<RoleSummary[]>();
  readonly groups = input.required<Record<string, readonly string[]>>();
  readonly held = input.required<ReadonlySet<string>>();
  readonly withEmail = input(false);
  readonly initial = input<AccessInput>({ roleIds: [], extraPermissions: [] });
  readonly submitLabel = input.required<string>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly submitted = output<AccessFormValue>();
  readonly cancelled = output();

  protected readonly email = signal('');
  protected readonly roleIds = linkedSignal(() => this.initial().roleIds);
  protected readonly extra = linkedSignal(() => this.initial().extraPermissions);

  protected readonly fromRoles = computed<ReadonlySet<string>>(() => {
    const chosen = new Set(this.roleIds());
    return new Set(this.roles().flatMap((r) => (chosen.has(r.id) ? r.permissions : [])));
  });

  protected readonly total = computed(() => new Set([...this.fromRoles(), ...this.extra()]).size);

  protected readonly valid = computed(
    () => this.total() > 0 && (!this.withEmail() || /^\S+@\S+\.\S+$/.test(this.email().trim())),
  );

  protected grantable(role: RoleSummary): boolean {
    return role.permissions.every((p) => this.held().has(p));
  }

  protected toggleRole(id: string, on: boolean): void {
    const rest = this.roleIds().filter((r) => r !== id);
    this.roleIds.set(on ? [...rest, id] : rest);
  }

  protected send(): void {
    if (!this.valid() || this.busy()) return;
    // Extra permissions a chosen role already gives are dropped: the role is the one source.
    const fromRoles = this.fromRoles();
    this.submitted.emit({
      email: this.email().trim(),
      roleIds: this.roleIds(),
      extraPermissions: this.extra().filter((p) => !fromRoles.has(p)),
    });
  }
}
