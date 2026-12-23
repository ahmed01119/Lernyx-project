import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import type { RoleSummary } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { roleLabel } from './permission-labels';
import { PermissionPicker } from './permission-picker';
import { TeamApi } from './team.api';

/** Creates a role, or edits one (`role` set): its name, a note and its permissions (D66). */
@Component({
  selector: 'app-role-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Alert, Button, PermissionPicker],
  template: `
    <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); save()">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'team.roles.name' | transloco }}</span>
          <input
            class="lx-input h-11"
            maxlength="60"
            required
            [value]="name()"
            (input)="name.set($any($event.target).value)"
          />
          @if (nameError(); as e) {
            <span class="text-tag text-accent-text">{{ e | transloco }}</span>
          }
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium"
            >{{ 'team.roles.description' | transloco }}
            <span class="font-normal text-muted">({{ 'common.optional' | transloco }})</span></span
          >
          <input
            class="lx-input h-11"
            maxlength="200"
            [value]="description()"
            (input)="description.set($any($event.target).value)"
          />
        </label>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-caption font-medium">{{ 'team.roles.permissions' | transloco }}</span>
        <app-permission-picker
          [groups]="groups()"
          [held]="held()"
          [openChosen]="false"
          [(value)]="permissions"
        />
      </div>

      @if (role(); as r) {
        @if (r.memberCount) {
          <p class="num m-0 text-caption text-muted">
            {{ r.memberCount | lxCount: 'team.roles.affects' }}
          </p>
        }
      }

      @if (error(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      <div class="flex flex-wrap items-center gap-2">
        <button appButton type="submit" variant="accent" [loading]="busy()" [disabled]="!valid()">
          {{ (role() ? 'common.save' : 'team.roles.create') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
        <span class="num ms-auto text-caption text-muted">{{
          permissions().length | lxCount: 'team.permCount'
        }}</span>
      </div>
    </form>
  `,
})
export class RoleEditor {
  private readonly api = inject(TeamApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly role = input<RoleSummary | null>(null);
  readonly groups = input.required<Record<string, readonly string[]>>();
  readonly held = input.required<ReadonlySet<string>>();
  readonly saved = output<RoleSummary>();
  readonly cancelled = output();

  /** A preset keeps its translated name until the owner writes another. */
  protected readonly name = linkedSignal(() => {
    const r = this.role();
    if (!r) return '';
    const label = roleLabel(r);
    return label.key ? this.transloco.translate(label.key, {}, this.language.lang()) : r.name;
  });
  protected readonly description = linkedSignal(() => this.role()?.description ?? '');
  protected readonly permissions = linkedSignal<string[]>(() => [
    ...(this.role()?.permissions ?? []),
  ]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly nameError = signal<string | null>(null);

  protected readonly valid = computed(
    () => this.name().trim().length >= 2 && this.permissions().length > 0,
  );

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    this.nameError.set(null);
    const input = {
      name: this.storedName(),
      description: this.description().trim() || undefined,
      permissions: this.permissions(),
    };
    try {
      const r = this.role();
      this.saved.emit(
        r ? await this.api.updateRole(r.id, input) : await this.api.createRole(input),
      );
    } catch (e) {
      const error = toApiError(e);
      if (error.fieldCode('name') === 'TAKEN') this.nameError.set('team.roles.nameTaken');
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  /** An unchanged translated preset name is saved as the stored one, so it stays translated. */
  private storedName(): string {
    const typed = this.name().trim();
    const r = this.role();
    const label = r ? roleLabel(r) : null;
    if (r && label?.key) {
      const shown = ['ar', 'en'].map((lang) => this.transloco.translate(label.key!, {}, lang));
      if (shown.includes(typed)) return r.name;
    }
    return typed;
  }
}
