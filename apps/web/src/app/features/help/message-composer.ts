import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { HELP_LIMITS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { PhotoButton } from '../../shared/ui/photo-button';

export interface ComposedMessage {
  body: string;
  picture: File | null;
}

/**
 * Words and one picture (M4.3), for asking, replying and answering. The parent sends the message
 * and calls `reset()` once it went.
 */
@Component({
  selector: 'app-message-composer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Alert, Button, Icon, PhotoButton],
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div class="flex flex-col gap-1">
      <textarea
        class="lx-input min-h-[96px]"
        rows="4"
        [maxLength]="limits.body"
        [value]="body()"
        [placeholder]="placeholder() | transloco"
        [attr.aria-label]="placeholder() | transloco"
        [disabled]="busy()"
        (input)="body.set($any($event.target).value)"
      ></textarea>
      <span dir="ltr" class="num self-end text-tag text-muted"
        >{{ body().length | lxNumber }} / {{ limits.body | lxNumber }}</span
      >
    </div>

    @if (preview(); as src) {
      <div class="flex items-center gap-3 rounded-row bg-row p-2">
        <img [src]="src" alt="" class="size-14 flex-none rounded-[10px] object-cover" />
        <span class="min-w-0 flex-1 truncate text-caption">{{
          'help.pictureAdded' | transloco
        }}</span>
        <button
          appButton
          type="button"
          variant="ghost"
          size="sm"
          [disabled]="busy()"
          (click)="clearPicture()"
        >
          <app-icon name="close" [size]="15" />{{ 'help.removePicture' | transloco }}
        </button>
      </div>
    }

    @if (pickError(); as e) {
      <app-alert>{{ e | transloco: { mb: limits.pictureBytes / 1024 / 1024 } }}</app-alert>
    }
    @if (error(); as e) {
      <app-alert>{{ e | transloco: { n: limits.openPerStudent } }}</app-alert>
    }

    <div class="flex flex-wrap items-center gap-2">
      <button
        appButton
        type="button"
        variant="accent"
        size="sm"
        [disabled]="!valid()"
        [loading]="busy()"
        (click)="submit()"
      >
        <app-icon name="arrow-back" [size]="15" class="ltr:-scale-x-100" />{{
          sendLabel() | transloco
        }}
      </button>
      @if (!picture()) {
        <label
          class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-caption font-medium text-muted hover:bg-row hover:text-fg"
        >
          <app-icon name="image" [size]="16" />{{ 'help.addPicture' | transloco }}
          <input
            type="file"
            class="sr-only"
            accept="image/jpeg,image/png,image/webp"
            [disabled]="busy()"
            (change)="pick($any($event.target))"
          />
        </label>
        <app-photo-button
          [disabled]="busy()"
          (photo)="take($event)"
          (refused)="pickError.set($event)"
        />
      }
      <ng-content />
    </div>
  `,
})
export class MessageComposer {
  readonly busy = input(false);
  /** A translation key of the last failure, shown under the words. */
  readonly error = input<string | null>(null);
  readonly placeholder = input('help.placeholder');
  readonly sendLabel = input('help.send');
  readonly send = output<ComposedMessage>();

  protected readonly limits = HELP_LIMITS;
  protected readonly body = signal('');
  protected readonly picture = signal<File | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly pickError = signal<string | null>(null);
  protected readonly valid = computed(() => this.body().trim().length > 0 && !this.busy());

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearPicture());
  }

  protected pick(field: HTMLInputElement): void {
    const file = field.files?.[0];
    field.value = '';
    if (file) this.take(file);
  }

  protected take(file: File): void {
    if (!file.type.startsWith('image/')) return this.pickError.set('help.pictureType');
    if (file.size > HELP_LIMITS.pictureBytes) return this.pickError.set('help.pictureTooLarge');
    this.pickError.set(null);
    this.clearPicture();
    this.picture.set(file);
    this.preview.set(URL.createObjectURL(file));
  }

  protected clearPicture(): void {
    const src = this.preview();
    if (src) URL.revokeObjectURL(src);
    this.preview.set(null);
    this.picture.set(null);
  }

  protected submit(): void {
    if (!this.valid()) return;
    this.send.emit({ body: this.body().trim(), picture: this.picture() });
  }

  /** Empties the form after the message went. */
  reset(): void {
    this.body.set('');
    this.clearPicture();
    this.pickError.set(null);
  }
}
