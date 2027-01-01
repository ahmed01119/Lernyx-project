import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { HandInFile } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';

/**
 * The files of a hand-in (M3.5a): pictures as small previews, PDFs as tiles; each opens whole in
 * a new tab. Addresses are short-lived, so they are asked for when the files show.
 */
@Component({
  selector: 'app-hand-in-files',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'block' },
  template: `
    <ul class="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-5">
      @for (f of files(); track f.id; let i = $index) {
        <li>
          <a
            class="group flex aspect-[3/4] flex-col overflow-hidden rounded-row border border-line bg-row text-fg no-underline hover:border-ink"
            target="_blank"
            rel="noopener"
            [attr.href]="urls()[f.id] ?? null"
            [attr.aria-label]="'assignments.openFile' | transloco: { n: (i + 1 | lxNumber) }"
          >
            @if (f.contentType.startsWith('image/') && urls()[f.id]) {
              <img [src]="urls()[f.id]" alt="" class="min-h-0 flex-1 bg-white object-cover" />
            } @else {
              <span class="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
                <app-icon
                  [name]="f.contentType === 'application/pdf' ? 'file' : 'image'"
                  [size]="28"
                />
                @if (f.contentType === 'application/pdf') {
                  <span class="text-tag font-semibold">PDF</span>
                }
              </span>
            }
            <span
              class="num flex items-center justify-between gap-2 border-t border-line bg-card px-2.5 py-1.5 text-tag"
            >
              <span>{{ 'assignments.fileN' | transloco: { n: (i + 1 | lxNumber) } }}</span>
              <span class="text-muted" dir="ltr">{{ size(f.sizeBytes) }}</span>
            </span>
          </a>
        </li>
      }
    </ul>
    @if (failed()) {
      <p class="m-0 mt-2 text-caption text-accent-text" role="alert">
        {{ 'assignments.filesError' | transloco }}
      </p>
    }
  `,
})
export class HandInFiles {
  readonly files = input.required<HandInFile[]>();
  /** Asks for a file's short-lived address. */
  readonly open = input.required<(fileId: string) => Promise<string>>();

  protected readonly urls = signal<Record<string, string>>({});
  protected readonly failed = signal(false);

  constructor() {
    effect(() => {
      const files = this.files();
      untracked(() => void this.load(files));
    });
  }

  protected size(bytes: number): string {
    return bytes >= 1024 * 1024
      ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  private async load(files: HandInFile[]): Promise<void> {
    this.failed.set(false);
    const urls: Record<string, string> = {};
    for (const f of files) {
      try {
        urls[f.id] = await this.open()(f.id);
      } catch {
        this.failed.set(true);
      }
    }
    this.urls.set(urls);
  }
}
