import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import type { AssistantState } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { AssistantApi } from './assistant.api';

/**
 * The owner's switch for the student's assistant (M10.4a, D122), on the workspace settings. Shows
 * nothing until Lernova opens the assistant.
 */
@Component({
  selector: 'app-assistant-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  host: { class: 'block empty:hidden' },
  template: `
    @if (state(); as s) {
      <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="m-0 text-heading font-semibold">{{ 'assistant.title' | transloco }}</h2>
          <span
            class="rounded-full px-2.5 py-0.5 text-tag font-semibold"
            [class]="s.enabled ? 'bg-positive-soft text-positive' : 'bg-row text-muted'"
            >{{ (s.enabled ? 'assistant.on' : 'assistant.off') | transloco }}</span
          >
        </div>
        <p class="m-0 text-caption">{{ 'assistant.body' | transloco }}</p>
        <ul class="m-0 flex list-disc flex-col gap-1 ps-5 text-caption">
          <li>{{ 'assistant.needsParent' | transloco }}</li>
          <li>{{ 'assistant.needsText' | transloco }}</li>
          <li>{{ 'assistant.youRead' | transloco }}</li>
          <li>{{ 'assistant.danger' | transloco }}</li>
        </ul>
        <p class="m-0 text-tag text-muted">{{ 'assistant.privacy' | transloco }}</p>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        @if (isOwner()) {
          <button
            appButton
            type="button"
            class="self-start"
            size="sm"
            [variant]="s.enabled ? 'outline' : 'ink'"
            [loading]="busy()"
            (click)="turn(!s.enabled)"
          >
            {{ (s.enabled ? 'assistant.turnOff' : 'assistant.turnOn') | transloco }}
          </button>
        } @else {
          <p class="m-0 text-tag text-muted">{{ 'assistant.ownerOnly' | transloco }}</p>
        }
      </section>
    }
  `,
})
export class AssistantSwitch {
  private readonly api = inject(AssistantApi);

  readonly isOwner = input(false);
  protected readonly state = signal<AssistantState | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // An extra on the page: when it cannot be read, the other settings are still there.
    void this.api.state().then(
      (s) => this.state.set(s.available ? s : null),
      () => undefined,
    );
  }

  protected async turn(enabled: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.turn(enabled);
      this.state.update((s) => s && { ...s, enabled });
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
