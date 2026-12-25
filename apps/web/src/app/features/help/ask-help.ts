import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Icon } from '../../shared/ui/icon';
import { type HelpTarget, MyHelpApi } from './help.api';
import { type ComposedMessage, MessageComposer } from './message-composer';

/**
 * «Ask about this» (M4.3): a closed line that opens into a short form, under a lesson, an exam's
 * result or one of its questions. Once sent it links to the request.
 */
@Component({
  selector: 'app-ask-help',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Icon, MessageComposer],
  host: { class: 'block' },
  template: `
    @if (sentId(); as id) {
      <p
        class="m-0 flex flex-wrap items-center gap-2 rounded-row bg-positive-soft px-3 py-2.5 text-caption"
        role="status"
      >
        <app-icon name="check" [size]="16" class="text-positive" />
        {{ 'help.sent' | transloco }}
        <a [routerLink]="['/learn/help', id]" class="font-semibold text-fg">{{
          'help.openRequest' | transloco
        }}</a>
      </p>
    } @else if (!open()) {
      <button
        type="button"
        (click)="open.set(true)"
        class="flex items-center gap-1.5 rounded-full border-0 bg-transparent p-0 text-caption font-medium text-accent-text hover:underline"
      >
        <app-icon name="chat" [size]="16" />{{ label() | transloco }}
      </button>
    } @else {
      <div class="flex flex-col gap-3 rounded-row bg-row p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="flex flex-col gap-0.5">
            <span class="text-caption font-semibold">{{ label() | transloco }}</span>
            <span class="text-tag text-muted">{{ 'help.askHint' | transloco }}</span>
          </div>
          <button
            type="button"
            (click)="open.set(false)"
            [attr.aria-label]="'common.cancel' | transloco"
            class="flex size-8 flex-none items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-card hover:text-fg"
          >
            <app-icon name="close" [size]="16" />
          </button>
        </div>
        <app-message-composer [busy]="busy()" [error]="error()" (send)="ask($event)" />
      </div>
    }
  `,
})
export class AskHelp {
  private readonly api = inject(MyHelpApi);
  readonly slug = input.required<string>();
  readonly target = input.required<HelpTarget>();
  readonly label = input('help.askLesson');

  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sentId = signal<string | null>(null);
  private readonly composer = viewChild(MessageComposer);

  protected async ask(message: ComposedMessage): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const request = await this.api.ask(this.slug(), this.target(), message.body, message.picture);
      this.composer()?.reset();
      this.sentId.set(request.id);
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
