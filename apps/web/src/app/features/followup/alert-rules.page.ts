import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ALERT_RULE_LIMITS, type AlertRule, type AlertRuleSetting } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FollowupApi } from './followup.api';

/**
 * The teacher's alert rules (M4.4a, D91 decision 4), /w/:slug/followup/rules: each preset rule
 * on or off, with its number. Worked out every morning at 7; saving needs `learning.alert.manage`.
 */
@Component({
  selector: 'app-alert-rules-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Button, Icon, ErrorState, SkeletonRows],
  template: `
    <div class="flex max-w-3xl flex-col gap-5">
      <div class="flex flex-col gap-1">
        <a
          routerLink=".."
          class="flex w-fit items-center gap-1 text-caption text-muted no-underline hover:text-fg"
          ><app-icon name="arrow-back" [size]="14" />{{ 'followup.title' | transloco }}</a
        >
        <h1 class="m-0 text-title font-semibold">{{ 'followup.rules.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'followup.rules.subtitle' | transloco }}</p>
      </div>

      @if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load()" />
      } @else if (rules(); as list) {
        <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); save()">
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            @for (r of list; track r.rule) {
              <li class="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
                <label class="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    class="lx-checkbox mt-1"
                    [checked]="r.enabled"
                    (change)="set(r.rule, { enabled: $any($event.target).checked })"
                  />
                  <span class="flex flex-col gap-0.5">
                    <span class="text-body font-semibold">{{
                      'followup.rule.' + r.rule | transloco
                    }}</span>
                    <span class="text-caption text-muted">{{
                      'followup.rules.about.' + r.rule | transloco
                    }}</span>
                  </span>
                </label>
                @if (limitOf(r.rule); as limit) {
                  <label class="flex flex-wrap items-center gap-2 ps-8 text-caption">
                    <span class="text-muted">{{
                      'followup.rules.when.' + r.rule | transloco
                    }}</span>
                    <input
                      type="number"
                      class="lx-input num h-9 w-24"
                      dir="ltr"
                      [min]="limit.min"
                      [max]="limit.max"
                      [disabled]="!r.enabled"
                      [value]="r.value"
                      [attr.aria-invalid]="invalid(r) || null"
                      (input)="set(r.rule, { value: $any($event.target).valueAsNumber })"
                    />
                    <span class="text-muted">{{
                      'followup.rules.unit.' + limit.unit | transloco
                    }}</span>
                    @if (invalid(r)) {
                      <span class="w-full text-accent-text">{{
                        'followup.rules.range' | transloco: { min: limit.min, max: limit.max }
                      }}</span>
                    }
                  </label>
                }
              </li>
            }
          </ul>
          @if (saveError(); as e) {
            <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
          }
          <div class="flex items-center gap-3">
            <button
              appButton
              type="submit"
              variant="accent"
              [loading]="saving()"
              [done]="saved()"
              [disabled]="anyInvalid()"
            >
              {{ 'common.save' | transloco }}
            </button>
            <span class="text-caption text-muted">{{ 'followup.rules.when7' | transloco }}</span>
          </div>
        </form>
      } @else {
        <app-skeleton-rows [rows]="6" />
      }
    </div>
  `,
})
export class AlertRulesPage {
  private readonly api = inject(FollowupApi);

  protected readonly rules = signal<AlertRuleSetting[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saveError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.rules.set(await this.api.rules());
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  protected limitOf(rule: AlertRule) {
    return ALERT_RULE_LIMITS[rule];
  }

  protected set(rule: AlertRule, change: Partial<AlertRuleSetting>): void {
    this.saved.set(false);
    this.rules.update((list) =>
      (list ?? []).map((r) =>
        r.rule === rule
          ? { ...r, ...change, value: change.value === undefined ? r.value : change.value }
          : r,
      ),
    );
  }

  protected invalid(r: AlertRuleSetting): boolean {
    const limit = ALERT_RULE_LIMITS[r.rule];
    if (!limit) return false;
    const v = r.value;
    return v === null || !Number.isInteger(v) || v < limit.min || v > limit.max;
  }

  protected anyInvalid(): boolean {
    return (this.rules() ?? []).some((r) => this.invalid(r));
  }

  protected async save(): Promise<void> {
    const rules = this.rules();
    if (!rules || this.anyInvalid()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      this.rules.set(await this.api.saveRules(rules));
      this.saved.set(true);
    } catch (err) {
      this.saveError.set(toApiError(err).messageKey);
    } finally {
      this.saving.set(false);
    }
  }
}
