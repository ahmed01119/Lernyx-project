import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  Pipe,
  type PipeTransform,
} from '@angular/core';
import type { PresetRoleKey } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Icon } from '../../shared/ui/icon';
import { COMING_PERMISSIONS, permissionKey, roleLabel } from './permission-labels';

/** A role's name in the active language (see `roleLabel`). */
@Pipe({ name: 'lxRole', pure: false })
export class RoleNamePipe implements PipeTransform {
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  transform(role: { name: string; presetKey: PresetRoleKey | null }): string {
    const label = roleLabel(role);
    return label.key ? this.transloco.translate(label.key, {}, this.language.lang()) : label.text;
  }
}

interface GroupView {
  key: string;
  codes: string[];
  chosen: number;
}

/**
 * Permissions in their groups, as checkboxes. Only what the acting member holds can be given (D66),
 * so the rest is not offered; `locked` ones come from elsewhere (a role) and show as given.
 * Chosen permissions that are not offered are kept as they are.
 */
@Component({
  selector: 'app-permission-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  template: `
    <div class="flex flex-col gap-2">
      @for (g of view(); track g.key) {
        <details
          class="group rounded-row bg-row open:bg-transparent open:ring-1 open:ring-line"
          [open]="g.chosen > 0 && openChosen()"
        >
          <summary
            class="flex cursor-pointer list-none items-center gap-2 rounded-row px-3 py-2.5 text-body font-medium select-none"
          >
            <span class="flex-1">{{ 'team.group.' + g.key | transloco }}</span>
            @if (g.chosen) {
              <span class="num rounded-full bg-ink px-2 py-0.5 text-tag text-on-ink">
                {{ g.chosen }}/{{ g.codes.length }}
              </span>
            }
            <app-icon
              name="chevron-down"
              [size]="16"
              class="text-muted transition-transform group-open:rotate-180"
            />
          </summary>
          <div class="flex flex-col gap-1 px-3 pb-3">
            @if (!disabled()) {
              <button
                type="button"
                class="self-start text-caption text-muted underline-offset-4 hover:text-fg hover:underline"
                (click)="toggleGroup(g)"
              >
                {{ (allChosen(g) ? 'team.picker.none' : 'team.picker.all') | transloco }}
              </button>
            }
            @for (code of g.codes; track code) {
              <label
                class="flex items-center gap-2.5 rounded-row px-1 py-1.5 text-caption"
                [class.cursor-pointer]="!disabled() && !locked().has(code)"
              >
                <input
                  type="checkbox"
                  class="size-4 accent-[var(--color-ink)]"
                  [checked]="isChosen(code)"
                  [disabled]="disabled() || locked().has(code)"
                  (change)="toggle(code, $any($event.target).checked)"
                />
                <span class="flex-1">{{ permissionKey(code) | transloco }}</span>
                @if (locked().has(code)) {
                  <span class="text-tag text-muted">{{ lockedLabel() }}</span>
                } @else if (coming.has(code)) {
                  <span class="rounded-full bg-row px-2 py-0.5 text-tag text-muted">{{
                    'team.picker.coming' | transloco
                  }}</span>
                }
              </label>
            }
          </div>
        </details>
      }
    </div>
  `,
})
export class PermissionPicker {
  /** The catalog's grantable groups. */
  readonly groups = input.required<Record<string, readonly string[]>>();
  /** What the acting member may give. */
  readonly held = input.required<ReadonlySet<string>>();
  /** Given by something else (e.g. the member's roles): shown checked, not editable here. */
  readonly locked = input<ReadonlySet<string>>(new Set());
  readonly lockedLabel = input('');
  readonly disabled = input(false);
  /** Open the groups that already have choices when the picker first shows. */
  readonly openChosen = input(true);
  readonly value = model.required<string[]>();

  protected readonly coming = COMING_PERMISSIONS;
  protected readonly permissionKey = permissionKey;

  protected readonly view = computed<GroupView[]>(() => {
    const chosen = new Set([...this.value(), ...this.locked()]);
    return Object.entries(this.groups()).flatMap(([key, codes]) => {
      const offered = codes.filter((c) => this.held().has(c));
      if (!offered.length) return [];
      return [{ key, codes: offered, chosen: offered.filter((c) => chosen.has(c)).length }];
    });
  });

  protected isChosen(code: string): boolean {
    return this.locked().has(code) || this.value().includes(code);
  }

  protected allChosen(g: GroupView): boolean {
    return g.codes.every((c) => this.isChosen(c));
  }

  protected toggle(code: string, on: boolean): void {
    const rest = this.value().filter((c) => c !== code);
    this.value.set(on ? [...rest, code] : rest);
  }

  protected toggleGroup(g: GroupView): void {
    const editable = g.codes.filter((c) => !this.locked().has(c));
    const rest = this.value().filter((c) => !editable.includes(c));
    this.value.set(this.allChosen(g) ? rest : [...rest, ...editable]);
  }
}
