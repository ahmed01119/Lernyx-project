import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { HELP_LIMITS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Icon } from '../../shared/ui/icon';
import type { ComposedMessage } from './message-composer';

/** The counter shows once a message gets this close to the limit. */
const COUNT_FROM = HELP_LIMITS.body - 300;
/** The box grows with the words up to this height, then scrolls. */
const MAX_BOX_PX = 168;

/**
 * The writing bar under a conversation (M4.3): words that grow the box, one picture, and send.
 * With a keyboard and mouse, Enter sends and Shift+Enter starts a new line; on a phone Enter is a
 * new line and the button sends. The parent sends and calls `reset()`, or `restore()` on failure.
 */
@Component({
  selector: 'app-chat-composer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Alert, Icon],
  host: { class: 'flex flex-col gap-2' },
  template: `
    @if (pickError(); as e) {
      <app-alert>{{ e | transloco: { mb: limits.pictureBytes / 1024 / 1024 } }}</app-alert>
    }
    @if (error(); as e) {
      <app-alert>{{ e | transloco }}</app-alert>
    }
    @if (pictures() && preview(); as src) {
      <div class="flex items-center gap-3 self-start rounded-row bg-row p-1.5 pe-2">
        <img [src]="src" alt="" class="size-12 flex-none rounded-[10px] object-cover" />
        <span class="text-caption">{{ 'help.pictureAdded' | transloco }}</span>
        <button
          type="button"
          class="flex size-8 items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-card hover:text-fg"
          [attr.aria-label]="'help.removePicture' | transloco"
          [title]="'help.removePicture' | transloco"
          [disabled]="busy()"
          (click)="clearPicture()"
        >
          <app-icon name="close" [size]="15" />
        </button>
      </div>
    }

    <div class="flex items-end gap-2">
      @if (pictures()) {
        <label
          class="flex size-11 flex-none cursor-pointer items-center justify-center rounded-full text-muted hover:bg-row hover:text-fg"
          [class.pointer-events-none]="busy()"
          [class.opacity-50]="busy()"
          [title]="'help.addPicture' | transloco"
        >
          <app-icon name="image" [size]="20" />
          <span class="sr-only">{{ 'help.addPicture' | transloco }}</span>
          <input
            type="file"
            class="sr-only"
            accept="image/jpeg,image/png,image/webp"
            [disabled]="busy()"
            (change)="pick($any($event.target))"
          />
        </label>
      }

      <div class="relative min-w-0 flex-1">
        <textarea
          #box
          rows="1"
          class="block max-h-[168px] min-h-11 w-full resize-none rounded-[22px] border border-transparent bg-row px-4 py-2.5 text-body leading-6 text-fg outline-none placeholder:text-muted focus:border-line"
          [maxLength]="limits.body"
          [value]="body()"
          [placeholder]="placeholder() | transloco"
          [attr.aria-label]="placeholder() | transloco"
          [attr.aria-keyshortcuts]="enterSends ? 'Enter' : null"
          (input)="typed($any($event.target))"
          (keydown.enter)="enter($any($event))"
        ></textarea>
      </div>

      <button
        type="button"
        class="flex size-11 flex-none items-center justify-center rounded-full border-0 bg-accent text-on-accent transition-opacity duration-150 disabled:opacity-40"
        [attr.aria-label]="sendLabel() | transloco"
        [title]="(enterSends ? 'help.chat.enterHint' : sendLabel()) | transloco"
        [disabled]="!valid()"
        (click)="submit()"
      >
        <app-icon name="arrow-back" [size]="19" class="ltr:-scale-x-100" />
      </button>
    </div>
    @if (body().length >= countFrom) {
      <span dir="ltr" class="num self-end text-tag text-muted"
        >{{ body().length | lxNumber }} / {{ limits.body | lxNumber }}</span
      >
    }
  `,
})
export class ChatComposer {
  readonly busy = input(false);
  /** A translation key of the last failure. */
  readonly error = input<string | null>(null);
  readonly placeholder = input('help.replyPlaceholder');
  readonly sendLabel = input('help.send');
  /** A picture may go with the words (not with the team's notes). */
  readonly pictures = input(true);
  readonly send = output<ComposedMessage>();

  private readonly injector = inject(Injector);
  private readonly box = viewChild.required<ElementRef<HTMLTextAreaElement>>('box');
  protected readonly limits = HELP_LIMITS;
  protected readonly countFrom = COUNT_FROM;
  protected readonly body = signal('');
  protected readonly picture = signal<File | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly pickError = signal<string | null>(null);
  protected readonly valid = computed(() => this.body().trim().length > 0 && !this.busy());
  /** A keyboard and a mouse: Enter sends. A touch screen: Enter is a new line. */
  protected readonly enterSends =
    typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearPicture());
  }

  protected typed(field: HTMLTextAreaElement): void {
    this.body.set(field.value);
    this.fit();
  }

  protected enter(event: KeyboardEvent): void {
    if (!this.enterSends || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.submit();
  }

  protected pick(field: HTMLInputElement): void {
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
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
    this.send.emit({ body: this.body().trim(), picture: this.pictures() ? this.picture() : null });
  }

  /** Empties the bar once the message is on its way. */
  reset(): void {
    this.body.set('');
    this.clearPicture();
    this.pickError.set(null);
    this.fit();
    this.box().nativeElement.focus();
  }

  /** Puts a message that did not go back in the bar. */
  restore(message: ComposedMessage): void {
    this.body.set(message.body);
    if (message.picture && !this.picture()) {
      this.picture.set(message.picture);
      this.preview.set(URL.createObjectURL(message.picture));
    }
    this.fit();
  }

  /** Grows the box with its words, after Angular wrote them. */
  private fit(): void {
    afterNextRender(
      () => {
        const el = this.box().nativeElement;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight + 2, MAX_BOX_PX)}px`;
      },
      { injector: this.injector },
    );
  }
}
