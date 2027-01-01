import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';

/** A gift's code (M8.4), for its payer to copy or send. */
@Component({
  selector: 'app-gift-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button, Icon],
  template: `
    <div class="flex flex-col items-center gap-3 rounded-row bg-row p-4 text-center">
      <span class="text-caption text-muted">{{ 'gifts.code' | transloco }}</span>
      <strong
        class="num text-kpi font-semibold tracking-[0.04em] whitespace-nowrap sm:text-title sm:tracking-[0.08em]"
        dir="ltr"
        >{{ code() }}</strong
      >
      <div class="flex flex-wrap justify-center gap-2">
        <a
          appButton
          variant="accent"
          size="sm"
          target="_blank"
          rel="noopener noreferrer"
          [href]="whatsapp()"
        >
          <app-icon name="chat" [size]="15" />{{ 'gifts.send' | transloco }}
        </a>
        <button appButton type="button" variant="outline" size="sm" (click)="copy()">
          <app-icon [name]="copied() ? 'check' : 'copy'" [size]="15" />{{
            (copied() ? 'payments.copied' : 'gifts.copy') | transloco
          }}
        </button>
      </div>
      <p class="m-0 text-caption text-muted">{{ 'gifts.codeHint' | transloco }}</p>
    </div>
  `,
})
export class GiftCode {
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly code = input.required<string>();
  readonly title = input.required<string>();
  readonly teacher = input.required<string>();

  protected readonly copied = signal(false);
  /** What whoever gets the gift reads: what it is, and the page that takes its code. */
  private readonly message = computed(() => {
    this.language.lang();
    return this.transloco.translate('gifts.message', {
      title: this.title(),
      teacher: this.teacher(),
      code: this.code(),
      link: `${window.location.origin}/redeem?code=${this.code()}`,
    });
  });
  protected readonly whatsapp = computed(
    () => `https://wa.me/?text=${encodeURIComponent(this.message())}`,
  );

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.message());
    } catch {
      // Not allowed here: the code is on screen to be copied by hand.
      return;
    }
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 2000);
  }
}
