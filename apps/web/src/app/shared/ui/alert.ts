import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon, type IconName } from './icon';

type Tone = 'error' | 'success' | 'info';

const TONES: Record<Tone, { box: string; icon: IconName }> = {
  error: { box: 'bg-accent-soft text-accent-text', icon: 'alert' },
  success: { box: 'bg-positive-soft text-positive', icon: 'check' },
  info: { box: 'bg-row text-fg', icon: 'inbox' },
};

/** Inline message above a form or a section. Errors are announced to screen readers. */
@Component({
  selector: 'app-alert',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block' },
  template: `
    <div
      [attr.role]="tone() === 'error' ? 'alert' : 'status'"
      class="flex animate-[lx-rise_320ms_var(--ease-lx)] items-start gap-2.5 rounded-row px-3.5 py-3 text-caption"
      [class]="style().box"
    >
      <app-icon [name]="style().icon" [size]="16" [stroke]="2" class="mt-0.5" />
      <span class="min-w-0 flex-1"><ng-content /></span>
    </div>
  `,
})
export class Alert {
  readonly tone = input<Tone>('error');
  protected readonly style = computed(() => TONES[this.tone()]);
}
