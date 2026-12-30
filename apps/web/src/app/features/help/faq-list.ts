import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { StudentFaq } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../../shared/ui/icon';
import { FaqsApi, type FaqWhere } from './help.api';

/**
 * Published common questions where a student stands (M10.1): on the course, or right before
 * asking about a lesson or a result. Takes no room when there are none.
 */
@Component({
  selector: 'app-faq-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  host: {
    class: 'flex-col gap-2',
    '[class.flex]': 'faqs().length',
    '[class.hidden]': '!faqs().length',
  },
  template: `
    @if (faqs().length) {
      <h2 class="m-0 font-semibold" [class]="heading() ? 'text-heading' : 'text-caption'">
        {{ 'faqs.student' | transloco }}
      </h2>
      <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
        @for (f of faqs(); track f.id) {
          <li>
            <details class="group rounded-row bg-row">
              <summary
                class="flex cursor-pointer list-none items-start gap-2 rounded-row px-3 py-2.5 text-caption font-medium [&::-webkit-details-marker]:hidden"
              >
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <bdi class="break-words">{{ f.question }}</bdi>
                  @if (heading() && f.item; as item) {
                    <span class="truncate text-tag font-normal text-muted"
                      ><bdi>{{ item.title }}</bdi></span
                    >
                  }
                </span>
                <app-icon
                  name="chevron-down"
                  [size]="16"
                  class="mt-0.5 text-muted transition-transform group-open:rotate-180"
                />
              </summary>
              <p class="m-0 px-3 pb-3 text-caption break-words whitespace-pre-line">
                <bdi>{{ f.answer }}</bdi>
              </p>
            </details>
          </li>
        }
      </ul>
    }
  `,
})
export class FaqList {
  private readonly api = inject(FaqsApi);
  readonly slug = input.required<string>();
  readonly where = input.required<FaqWhere>();
  /** A section of its own, with the lesson of each question. */
  readonly heading = input(false, { transform: booleanAttribute });
  /** Asks again when it changes: an exam's questions show once its right answers do. */
  readonly version = input(0);

  protected readonly faqs = signal<StudentFaq[]>([]);

  constructor() {
    effect(() => {
      const [slug, where] = [this.slug(), this.where()];
      this.version();
      untracked(() => void this.load(slug, where));
    });
  }

  private async load(slug: string, where: FaqWhere): Promise<void> {
    let faqs: StudentFaq[] = [];
    try {
      faqs = await this.api.mine(slug, where);
    } catch {
      // An extra on the page: without it, the student asks as before.
    }
    if (where === this.where()) this.faqs.set(faqs);
  }
}
