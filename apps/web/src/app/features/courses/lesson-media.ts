import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import type { LessonOutline, MediaKind, MediaSummary, StorageUsage } from '@edu/shared';
import { MEDIA_RULES } from '@edu/shared';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxBytesPipe, LxDurationPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { PlayVideo } from '../../shared/video/play-video';
import type { VideoAddress } from '../../shared/video/video-source';
import { MediaApi } from './media.api';
import { UploadQueue } from './upload-queue';

/**
 * A lesson's videos and PDF files (M1.2): the list with each file's state, uploads in progress,
 * watching a video or opening a PDF, removing a file, and the plan storage used.
 */
@Component({
  selector: 'app-lesson-media',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxBytesPipe, LxDurationPipe, Alert, Button, Icon, PlayVideo],
  host: { class: 'flex flex-col gap-2.5 border-t border-line pt-3' },
  template: `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h4 class="m-0 text-caption font-semibold">{{ 'media.title' | transloco }}</h4>
      @if (canUpload()) {
        <div class="flex flex-wrap gap-2">
          @for (kind of kinds; track kind) {
            <label
              class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-line bg-card px-4 text-caption font-semibold transition-colors duration-150 hover:bg-row focus-within:ring-2 focus-within:ring-ink"
            >
              <app-icon [name]="kind === 'VIDEO' ? 'film' : 'file'" [size]="16" />
              {{ 'media.add.' + kind | transloco }}
              <input
                type="file"
                class="sr-only"
                [accept]="accept[kind]"
                [attr.data-kind]="kind"
                (change)="pick(kind, $event)"
              />
            </label>
          }
        </div>
      }
    </div>

    @if (notice(); as key) {
      <app-alert>{{ key | transloco }}</app-alert>
    }

    @if (!lesson().media.length && !uploads().length) {
      <p class="m-0 text-caption text-muted">{{ 'media.empty' | transloco }}</p>
    }

    <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
      @for (item of lesson().media; track item.id) {
        <li class="flex flex-col gap-2 rounded-row bg-row p-2.5">
          <div class="flex items-center gap-2.5">
            <span
              class="flex size-8 flex-none items-center justify-center rounded-full"
              [class]="item.status === 'FAILED' ? 'bg-accent-soft text-accent-text' : 'bg-card'"
            >
              <app-icon [name]="item.kind === 'VIDEO' ? 'film' : 'file'" [size]="15" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-caption font-medium"
                ><bdi>{{ item.fileName }}</bdi></span
              >
              <span class="num text-tag text-muted">
                {{ item.sizeBytes | lxBytes }}
                @if (item.durationSeconds !== null) {
                  · {{ item.durationSeconds | lxDuration }}
                }
                @if (item.status === 'FAILED') {
                  ·
                  <span class="text-accent-text">{{
                    'media.invalid.' + item.kind | transloco
                  }}</span>
                } @else if (item.status !== 'READY') {
                  · {{ 'media.status.' + item.status | transloco }}
                }
              </span>
            </span>
            @if (item.status === 'READY') {
              <button
                type="button"
                class="lx-icon-btn"
                [attr.aria-label]="
                  (item.kind === 'VIDEO'
                    ? playing() === item.id
                      ? 'media.hide'
                      : 'media.watch'
                    : 'media.open'
                  ) | transloco
                "
                [title]="
                  (item.kind === 'VIDEO'
                    ? playing() === item.id
                      ? 'media.hide'
                      : 'media.watch'
                    : 'media.open'
                  ) | transloco
                "
                (click)="item.kind === 'VIDEO' ? toggleVideo(item) : openFile(item)"
              >
                <app-icon
                  [name]="
                    item.kind === 'VIDEO'
                      ? playing() === item.id
                        ? 'close'
                        : 'play'
                      : 'external-link'
                  "
                  [size]="16"
                />
              </button>
            }
            @if (canUpload()) {
              <button
                type="button"
                class="lx-icon-btn"
                [attr.aria-label]="'media.remove' | transloco"
                [title]="'media.remove' | transloco"
                (click)="confirming.set(item.id)"
              >
                <app-icon name="trash" [size]="16" />
              </button>
            }
          </div>
          @if (confirming() === item.id) {
            <div class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2">
              <span class="flex-1 text-caption text-accent-text">{{
                'media.removeConfirm' | transloco
              }}</span>
              <button
                appButton
                type="button"
                variant="accent"
                size="sm"
                [loading]="busy()"
                (click)="remove(item)"
              >
                {{ 'courses.delete' | transloco }}
              </button>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                (click)="confirming.set(null)"
              >
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          }
          @if (playing() === item.id && address(); as at) {
            <video
              class="aspect-video w-full rounded-row bg-black"
              controls
              preload="metadata"
              [appPlayVideo]="at"
              [attr.aria-label]="item.fileName"
            ></video>
          }
        </li>
      }

      @for (upload of uploads(); track upload.key) {
        <li class="flex flex-col gap-2 rounded-row bg-row p-2.5" aria-live="polite">
          <div class="flex items-center gap-2.5">
            <span class="flex size-8 flex-none items-center justify-center rounded-full bg-card">
              <app-icon name="upload" [size]="15" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-caption font-medium"
                ><bdi>{{ upload.fileName }}</bdi></span
              >
              <span
                class="num text-tag"
                [class]="upload.errorKey ? 'text-accent-text' : 'text-muted'"
              >
                @if (upload.errorKey) {
                  {{ upload.errorKey | transloco }}
                } @else if (upload.state === 'checking') {
                  {{ 'media.checking' | transloco }}
                } @else {
                  {{ upload.sentBytes | lxBytes }} / {{ upload.sizeBytes | lxBytes }} ·
                  {{ percent(upload.sentBytes, upload.sizeBytes) }}%
                }
              </span>
            </span>
            <button
              type="button"
              class="lx-icon-btn"
              [attr.aria-label]="
                (upload.state === 'failed' ? 'media.dismiss' : 'media.cancel') | transloco
              "
              [title]="(upload.state === 'failed' ? 'media.dismiss' : 'media.cancel') | transloco"
              (click)="
                upload.state === 'failed' ? queue.dismiss(upload.key) : queue.cancel(upload.key)
              "
            >
              <app-icon name="close" [size]="16" />
            </button>
          </div>
          @if (!upload.errorKey) {
            <span class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
              <span
                class="block h-full rounded-full bg-ink transition-[width] duration-300 ease-lx"
                [style.width.%]="percent(upload.sentBytes, upload.sizeBytes)"
              ></span>
            </span>
          }
        </li>
      }
    </ul>

    @if (usage(); as u) {
      <p class="num m-0 text-tag text-muted">
        {{
          'media.usage'
            | transloco: { used: (u.usedBytes | lxBytes), limit: (u.limitBytes | lxBytes) }
        }}
      </p>
    }
  `,
})
export class LessonMedia implements OnInit {
  private readonly api = inject(MediaApi);
  protected readonly queue = inject(UploadQueue);

  readonly lesson = input.required<LessonOutline>();
  readonly canUpload = input(false);
  /** The lesson's list after a removal. */
  readonly mediaChange = output<MediaSummary[]>();

  protected readonly kinds: MediaKind[] = ['VIDEO', 'DOCUMENT'];
  protected readonly accept: Record<MediaKind, string> = {
    VIDEO: [...MEDIA_RULES.VIDEO.extensions, ...MEDIA_RULES.VIDEO.contentTypes].join(','),
    DOCUMENT: [...MEDIA_RULES.DOCUMENT.extensions, ...MEDIA_RULES.DOCUMENT.contentTypes].join(','),
  };

  protected readonly uploads = computed(() => {
    this.queue.uploads();
    return this.queue.forLesson(this.lesson().id);
  });
  protected readonly usage = signal<StorageUsage | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly playing = signal<string | null>(null);
  protected readonly address = signal<VideoAddress | null>(null);

  constructor() {
    // The storage line follows every upload of this lesson that ends.
    this.queue.finished.pipe(takeUntilDestroyed()).subscribe(({ lessonId }) => {
      if (lessonId === this.lesson().id && this.canUpload()) void this.loadUsage();
    });
  }

  ngOnInit(): void {
    if (this.canUpload()) void this.loadUsage();
  }

  protected percent(sent: number, size: number): number {
    return size ? Math.floor((sent / size) * 100) : 0;
  }

  protected pick(kind: MediaKind, event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    const problem = this.queue.check(file, kind);
    this.notice.set(problem);
    if (problem) return;
    const usage = this.usage();
    if (usage && usage.usedBytes + file.size > usage.limitBytes) {
      this.notice.set('errors.STORAGE_LIMIT_REACHED');
      return;
    }
    this.queue.add(this.lesson().id, kind, file);
  }

  protected async toggleVideo(item: MediaSummary): Promise<void> {
    if (this.playing() === item.id) {
      this.playing.set(null);
      this.address.set(null);
      return;
    }
    try {
      this.address.set(await this.api.url(item.id));
      this.playing.set(item.id);
    } catch (e) {
      this.notice.set(toApiError(e).messageKey);
    }
  }

  protected async openFile(item: MediaSummary): Promise<void> {
    // Opened at once (a window opened after waiting is blocked), then pointed at the file.
    const tab = window.open('about:blank', '_blank');
    try {
      const { url } = await this.api.url(item.id);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      }
    } catch (e) {
      tab?.close();
      this.notice.set(toApiError(e).messageKey);
    }
  }

  protected async remove(item: MediaSummary): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.remove(item.id);
      if (this.playing() === item.id) this.playing.set(null);
      this.confirming.set(null);
      this.mediaChange.emit(this.lesson().media.filter((m) => m.id !== item.id));
      void this.loadUsage();
    } catch (e) {
      this.notice.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  async loadUsage(): Promise<void> {
    try {
      this.usage.set(await this.api.usage());
    } catch {
      // The line is a hint; without it the API still enforces the limit.
    }
  }
}
