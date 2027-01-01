import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type BookDetail,
  type CourseSummary,
  PHOTO_SOURCE_MAX_BYTES,
  SAMPLE_PAGES_MAX,
} from '@edu/shared';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxBytesPipe, LxDatePipe } from '../../core/i18n/format.pipes';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { CourseForm } from '../courses/course-form';
import type { CourseFields } from '../courses/courses.api';
import { CoursesApi } from '../courses/courses.api';
import { PriceCard } from '../commerce/price-card';
import { UploadQueue } from '../courses/upload-queue';
import { PhotoCropper } from '../public-page/photo-cropper';
import { BookEditions } from './book-editions';
import { BookCover } from './book-cover';
import { BookStatusChip } from './book-status-chip';
import { BooksApi, type NewEdition } from './books.api';

/** Picture types the cover accepts before cropping (as the public page photo, M1.4a). */
const COVER_SOURCE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * One book (M1.6a): its details, cover, PDF, free sample pages, the courses it goes with, and
 * publishing. The server reads the PDF's pages and cuts the sample from it.
 */
@Component({
  selector: 'app-book-editor-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .crop-row {
      grid-column: 1 / -1;
    }
  `,
  imports: [
    PriceCard,
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxBytesPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    CourseForm,
    PhotoCropper,
    BookCover,
    BookEditions,
    BookStatusChip,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-[960px] flex-col gap-5">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'books.title' | transloco
        }}
      </a>

      @if (loading()) {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (book(); as b) {
        @if (notice(); as n) {
          <app-alert>{{ n | transloco }}</app-alert>
        }

        <!-- Head: cover and details -->
        <section class="grid gap-6 rounded-card bg-card p-6 shadow-card sm:grid-cols-[180px_1fr]">
          <!-- While cropping, the cropper takes the whole row so it never sits over the details. -->
          <div class="flex flex-col gap-2" [class.crop-row]="coverFile()">
            @if (coverFile(); as f) {
              <app-photo-cropper
                [file]="f"
                shape="book"
                frameLabel="books.cover.frame"
                [busy]="busy() === 'cover'"
                (cropped)="saveCover($event)"
                (cancelled)="coverFile.set(null)"
                (unreadable)="coverUnreadable()"
              />
            } @else {
              <app-book-cover [url]="b.coverUrl" [title]="b.title" />
              @if (canManage) {
                <div class="flex flex-wrap gap-1">
                  <label class="lx-pill-link cursor-pointer bg-row px-3 text-fg">
                    <input
                      #coverInput
                      type="file"
                      class="sr-only"
                      accept="image/jpeg,image/png,image/webp"
                      (change)="pickCover(coverInput)"
                    />
                    <app-icon name="upload" [size]="14" />{{
                      (b.coverUrl ? 'books.cover.change' : 'books.cover.add') | transloco
                    }}
                  </label>
                  @if (b.coverUrl) {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [loading]="busy() === 'cover'"
                      (click)="removeCover()"
                    >
                      {{ 'books.cover.remove' | transloco }}
                    </button>
                  }
                </div>
              }
            }
          </div>

          <div class="flex min-w-0 flex-col gap-3" [class.crop-row]="coverFile()">
            @if (editingDetails()) {
              <app-course-form
                [showKind]="false"
                labels="books"
                [initial]="detailsFields()"
                [submitLabel]="'common.save' | transloco"
                [cancelable]="true"
                [save]="saveDetails"
                (cancelled)="editingDetails.set(false)"
              />
            } @else {
              <app-book-status-chip [status]="b.status" class="self-start" />
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ b.title }}</bdi>
              </h1>
              <p class="num m-0 text-caption text-muted">
                {{ taxonomy.gradeName(b.gradeLevelId) }} ·
                {{ taxonomy.subjectName(b.subjectId) }}
                @if (b.pageCount) {
                  · {{ b.pageCount | lxCount: 'books.pageCount' }}
                }
              </p>
              @if (b.description) {
                <p class="m-0 text-body whitespace-pre-line">
                  <bdi>{{ b.description }}</bdi>
                </p>
              }
              @if (canManage) {
                <div class="mt-auto flex flex-wrap gap-2 pt-2">
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    (click)="editingDetails.set(true)"
                  >
                    <app-icon name="pencil" [size]="15" />{{ 'books.editDetails' | transloco }}
                  </button>
                  @if (confirmingDelete()) {
                    <span
                      class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-1.5"
                    >
                      <span class="text-caption text-accent-text">{{
                        'books.deleteConfirm' | transloco
                      }}</span>
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="busy() === 'delete'"
                        (click)="remove()"
                      >
                        {{ 'courses.delete' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="confirmingDelete.set(false)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </span>
                  } @else {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="confirmingDelete.set(true)"
                    >
                      <app-icon name="trash" [size]="15" />{{ 'books.delete' | transloco }}
                    </button>
                  }
                </div>
              }
            }
          </div>
        </section>

        <!-- Publishing -->
        <section class="flex flex-wrap items-center gap-4 rounded-card bg-card p-6 shadow-card">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <h2 class="m-0 text-heading font-semibold">{{ 'books.publishing' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">
              @switch (b.status) {
                @case ('PUBLISHED') {
                  {{ 'books.publishedSince' | transloco: { date: (b.publishedAt | lxDate) } }}
                }
                @case ('ARCHIVED') {
                  {{ 'books.archivedNote' | transloco }}
                }
                @default {
                  {{ (b.hasFile ? 'books.draftNote' : 'books.needsFile') | transloco }}
                }
              }
            </p>
          </div>
          @if (canManage) {
            <div class="flex flex-wrap gap-2">
              @if (b.status !== 'PUBLISHED') {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [disabled]="!b.hasFile"
                  [loading]="busy() === 'publish'"
                  (click)="setStatus('publish')"
                >
                  {{ 'books.publish' | transloco }}
                </button>
              }
              @if (b.status !== 'DRAFT') {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [loading]="busy() === 'unpublish'"
                  (click)="setStatus('unpublish')"
                >
                  {{ 'books.unpublish' | transloco }}
                </button>
              }
              @if (b.status === 'PUBLISHED') {
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [loading]="busy() === 'archive'"
                  (click)="setStatus('archive')"
                >
                  {{ 'books.archive' | transloco }}
                </button>
              }
            </div>
          }
        </section>

        <!-- Price and access (M2.1) -->
        <app-price-card [owner]="{ kind: 'books', id: b.id }" [canEdit]="canPrice" />

        <!-- The PDF -->
        <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
          <div class="flex flex-col gap-1">
            <h2 class="m-0 text-heading font-semibold">{{ 'books.file.title' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">{{ 'books.file.hint' | transloco }}</p>
          </div>
          @if (b.file; as f) {
            <div class="flex flex-wrap items-center gap-3 rounded-row bg-row p-2.5">
              <span class="flex size-9 flex-none items-center justify-center rounded-full bg-card">
                <app-icon name="file" [size]="16" />
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-caption font-medium"
                  ><bdi>{{ f.fileName }}</bdi></span
                >
                <span class="num text-tag text-muted"
                  >{{ f.sizeBytes | lxBytes }} ·
                  {{ b.pageCount ?? 0 | lxCount: 'books.pageCount' }}</span
                >
              </span>
              <a
                appButton
                variant="ghost"
                size="sm"
                target="_blank"
                [routerLink]="['/t', slug, 'b', b.id, 'read']"
              >
                <app-icon name="book" [size]="15" />{{ 'books.file.preview' | transloco }}
              </a>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [loading]="opening() === 'file'"
                (click)="open('file')"
              >
                <app-icon name="external-link" [size]="15" />{{ 'books.file.open' | transloco }}
              </button>
            </div>
          }
          @for (u of uploads(); track u.key) {
            <div class="flex flex-col gap-2 rounded-row bg-row p-2.5" aria-live="polite">
              <div class="flex items-center gap-2.5">
                <span
                  class="flex size-8 flex-none items-center justify-center rounded-full bg-card"
                >
                  <app-icon name="upload" [size]="15" />
                </span>
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="truncate text-caption font-medium"
                    ><bdi>{{ u.fileName }}</bdi></span
                  >
                  <span
                    class="num text-tag"
                    [class]="u.errorKey ? 'text-accent-text' : 'text-muted'"
                  >
                    @if (u.errorKey) {
                      {{ u.errorKey | transloco }}
                    } @else if (u.state === 'checking') {
                      {{ 'books.file.reading' | transloco }}
                    } @else {
                      {{ u.sentBytes | lxBytes }} / {{ u.sizeBytes | lxBytes }} ·
                      {{ percent(u.sentBytes, u.sizeBytes) }}%
                    }
                  </span>
                </span>
                <button
                  type="button"
                  class="lx-icon-btn"
                  [attr.aria-label]="'common.cancel' | transloco"
                  (click)="u.errorKey ? queue.dismiss(u.key) : queue.cancel(u.key)"
                >
                  <app-icon name="close" [size]="15" />
                </button>
              </div>
              @if (!u.errorKey) {
                <span class="h-1 overflow-hidden rounded-full bg-card">
                  <span
                    class="block h-full rounded-full bg-ink transition-[width]"
                    [style.width.%]="percent(u.sentBytes, u.sizeBytes)"
                  ></span>
                </span>
              }
            </div>
          }
          @if (fileError(); as e) {
            <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
          }
          @if (canManage && !uploading()) {
            <label class="lx-pill-link cursor-pointer self-start bg-ink text-on-ink">
              <input
                #fileInput
                type="file"
                class="sr-only"
                accept="application/pdf,.pdf"
                (change)="pickFile(fileInput)"
              />
              <app-icon name="upload" [size]="15" />{{
                (b.file ? 'books.file.replace' : 'books.file.add') | transloco
              }}
            </label>
            @if (b.file) {
              <p class="m-0 text-caption text-muted">
                {{ 'books.file.replaceHint' | transloco }}
              </p>
            }
          }
        </section>

        <!-- Editions (M9.2) -->
        @if (b.file && (canManage || b.editions.length)) {
          <app-book-editions
            [book]="b"
            [canManage]="canManage"
            [uploading]="uploading()"
            (changed)="keep($event)"
            (released)="release($event.file, $event.edition)"
          />
        }

        <!-- Sample, printed copy, courses -->
        <section class="flex flex-col gap-5 rounded-card bg-card p-6 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'books.showing' | transloco }}</h2>

          <div class="flex flex-col gap-2">
            <label for="sample-pages" class="text-caption font-medium">{{
              'books.sample.label' | transloco
            }}</label>
            <div class="flex flex-wrap items-center gap-3">
              <input
                #sampleBox
                id="sample-pages"
                type="number"
                class="lx-input num w-24"
                min="0"
                [max]="sampleMax"
                [value]="samplePages()"
                [disabled]="!canManage"
                (input)="samplePages.set(clampSample(+sampleBox.value))"
              />
              @if (b.sample) {
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [loading]="opening() === 'sample'"
                  (click)="open('sample')"
                >
                  <app-icon name="external-link" [size]="15" />{{
                    'books.sample.open'
                      | transloco: { pages: (b.samplePages | lxCount: 'books.pageCount') }
                  }}
                </button>
              }
            </div>
            <span class="text-caption text-muted">{{ 'books.sample.hint' | transloco }}</span>
          </div>

          <div class="flex items-start gap-2.5 text-caption">
            <input
              #printedBox
              id="also-printed"
              type="checkbox"
              class="lx-checkbox mt-px"
              [checked]="alsoPrinted()"
              [disabled]="!canManage"
              (change)="alsoPrinted.set(printedBox.checked)"
            />
            <label for="also-printed" class="flex cursor-pointer flex-col gap-0.5">
              <span class="font-medium">{{ 'books.printed.label' | transloco }}</span>
              <span class="text-muted">{{ 'books.printed.hint' | transloco }}</span>
            </label>
          </div>

          <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
            <legend class="mb-1 p-0 text-caption font-medium">
              {{ 'books.courses.label' | transloco }}
            </legend>
            <span class="text-caption text-muted">{{ 'books.courses.hint' | transloco }}</span>
            @if (!courses().length) {
              <span class="text-caption text-muted">{{ 'books.courses.none' | transloco }}</span>
            }
            <div class="grid gap-1.5 sm:grid-cols-2">
              @for (c of courses(); track c.id) {
                <label
                  class="flex cursor-pointer items-center gap-2.5 rounded-row bg-row px-3 py-2 text-caption"
                >
                  <input
                    type="checkbox"
                    class="lx-checkbox"
                    [checked]="linked().has(c.id)"
                    [disabled]="!canManage"
                    (change)="toggleCourse(c.id)"
                  />
                  <bdi>{{ c.title }}</bdi>
                </label>
              }
            </div>
          </fieldset>

          @if (canManage) {
            <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
              <button
                appButton
                type="button"
                variant="ink"
                size="sm"
                [disabled]="!showingChanged()"
                [loading]="busy() === 'showing'"
                (click)="saveShowing()"
              >
                {{ 'common.save' | transloco }}
              </button>
              @if (showingSaved()) {
                <span class="flex items-center gap-1 text-caption text-positive"
                  ><app-icon name="check" [size]="14" />{{ 'settings.saved' | transloco }}</span
                >
              }
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class BookEditorPage implements OnInit {
  private readonly api = inject(BooksApi);
  private readonly coursesApi = inject(CoursesApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly queue = inject(UploadQueue);
  protected readonly taxonomy = inject(Taxonomy);
  /** The workspace's public address, from the console's route. */
  protected readonly slug =
    inject(ActivatedRoute)
      .pathFromRoot.map((r) => r.snapshot.paramMap.get('slug'))
      .find(Boolean) ?? '';
  protected readonly canManage = inject(WorkspaceContext).can('content.book.manage');
  protected readonly canPrice = inject(WorkspaceContext).can('commerce.price.edit');

  private readonly editions = viewChild(BookEditions);

  /** Route parameter. */
  readonly bookId = input.required<string>();

  protected readonly sampleMax = SAMPLE_PAGES_MAX;
  protected readonly book = signal<BookDetail | null>(null);
  protected readonly courses = signal<CourseSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly opening = signal<'file' | 'sample' | null>(null);
  protected readonly editingDetails = signal(false);
  protected readonly confirmingDelete = signal(false);
  protected readonly coverFile = signal<File | null>(null);
  protected readonly showingSaved = signal(false);

  // The "how it shows" form, saved together.
  protected readonly samplePages = signal(0);
  protected readonly alsoPrinted = signal(false);
  protected readonly linked = signal<Set<string>>(new Set());

  private readonly owner = computed(() => `book:${this.bookId()}`);
  protected readonly uploads = computed(() =>
    this.queue.uploads().filter((u) => u.lessonId === this.owner() && u.state !== 'done'),
  );
  protected readonly uploading = computed(() =>
    this.uploads().some((u) => u.state === 'uploading' || u.state === 'checking'),
  );

  protected readonly detailsFields = computed<Partial<CourseFields> | null>(() => {
    const b = this.book();
    return b
      ? {
          title: b.title,
          gradeLevelId: b.gradeLevelId,
          subjectId: b.subjectId,
          description: b.description ?? '',
        }
      : null;
  });

  protected readonly showingChanged = computed(() => {
    const b = this.book();
    if (!b) return false;
    const before = new Set(b.courses.map((c) => c.id));
    const now = this.linked();
    return (
      b.samplePages !== this.samplePages() ||
      b.alsoPrinted !== this.alsoPrinted() ||
      before.size !== now.size ||
      [...now].some((id) => !before.has(id))
    );
  });

  constructor() {
    // A finished upload of this book's PDF: show the file the server read.
    this.queue.finished.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((done) => {
      if (done.lessonId === this.owner()) void this.refresh();
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [book, courses] = await Promise.all([
        this.api.get(this.bookId()),
        this.coursesApi.list(null, 100).catch(() => ({ items: [], nextCursor: null })),
        this.taxonomy.load(),
      ]);
      this.courses.set(courses.items);
      this.take(book);
    } catch (e) {
      const error = toApiError(e);
      this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected percent(sent: number, size: number): number {
    return size ? Math.floor((sent / size) * 100) : 0;
  }

  protected clampSample(n: number): number {
    return Number.isFinite(n) ? Math.min(SAMPLE_PAGES_MAX, Math.max(0, Math.round(n))) : 0;
  }

  protected toggleCourse(id: string): void {
    this.linked.update((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    this.showingSaved.set(false);
  }

  protected readonly saveDetails = async (fields: CourseFields): Promise<void> => {
    const b = this.book()!;
    try {
      this.take(
        await this.api.update(b.id, b.version, {
          title: fields.title,
          gradeLevelId: fields.gradeLevelId,
          subjectId: fields.subjectId,
          description: fields.description,
        }),
      );
      this.editingDetails.set(false);
    } catch (e) {
      if (toApiError(e).code === 'VERSION_CONFLICT') await this.refresh();
      throw e;
    }
  };

  protected async saveShowing(): Promise<void> {
    await this.act('showing', async (b) => {
      this.take(
        await this.api.update(b.id, b.version, {
          samplePages: this.samplePages(),
          alsoPrinted: this.alsoPrinted(),
          courseIds: [...this.linked()],
        }),
      );
      this.showingSaved.set(true);
    });
  }

  protected async setStatus(action: 'publish' | 'unpublish' | 'archive'): Promise<void> {
    await this.act(action, async (b) => this.take(await this.api.status(b.id, action, b.version)));
  }

  protected async remove(): Promise<void> {
    await this.act('delete', async (b) => {
      await this.api.remove(b.id);
      await this.router.navigate(['..'], { relativeTo: this.route, replaceUrl: true });
    });
  }

  protected pickFile(box: HTMLInputElement): void {
    const file = box.files?.[0];
    box.value = '';
    if (file) this.upload(file);
  }

  protected release(file: File, edition: NewEdition): void {
    if (this.upload(file, edition)) this.editions()?.close();
  }

  /** Sends the PDF up; false when it cannot be the book's file. */
  private upload(file: File, edition?: NewEdition): boolean {
    this.fileError.set(this.queue.check(file, 'DOCUMENT'));
    if (this.fileError()) return false;
    const id = this.bookId();
    this.queue.add(this.owner(), 'DOCUMENT', file, {
      start: (f) => this.api.startFile(id, f),
      complete: (mediaId) => this.api.completeFile(id, mediaId, edition),
    });
    return true;
  }

  protected async open(part: 'file' | 'sample'): Promise<void> {
    // Opened before the address arrives, so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    this.opening.set(part);
    try {
      const { url } = await this.api.fileUrl(this.bookId(), part);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      this.notice.set(toApiError(e).messageKey);
    } finally {
      this.opening.set(null);
    }
  }

  protected pickCover(box: HTMLInputElement): void {
    const file = box.files?.[0];
    box.value = '';
    if (!file) return;
    if (!COVER_SOURCE_TYPES.includes(file.type)) {
      this.notice.set('publicPage.photo.wrongType');
      return;
    }
    if (file.size > PHOTO_SOURCE_MAX_BYTES) {
      this.notice.set('publicPage.photo.tooBig');
      return;
    }
    this.notice.set(null);
    this.coverFile.set(file);
  }

  protected coverUnreadable(): void {
    this.coverFile.set(null);
    this.notice.set('publicPage.photo.unreadable');
  }

  protected async saveCover(blob: Blob): Promise<void> {
    await this.act('cover', async (b) => {
      this.take(await this.api.setCover(b.id, blob));
      this.coverFile.set(null);
    });
  }

  protected async removeCover(): Promise<void> {
    await this.act('cover', async (b) => this.take(await this.api.clearCover(b.id)));
  }

  /** Runs one change, showing its error; a stale version reloads the book. */
  private async act(name: string, run: (book: BookDetail) => Promise<void>): Promise<void> {
    const b = this.book();
    if (!b || this.busy()) return;
    this.busy.set(name);
    this.notice.set(null);
    try {
      await run(b);
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'VERSION_CONFLICT') await this.refresh();
      this.notice.set(error.messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  private async refresh(): Promise<void> {
    try {
      this.take(await this.api.get(this.bookId()));
    } catch {
      // Keep what is shown; the next action reports the problem.
    }
  }

  /** The book changed elsewhere on the page: what is typed in the form below stays. */
  protected keep(book: BookDetail): void {
    this.book.set(book);
  }

  private take(book: BookDetail): void {
    this.book.set(book);
    this.showingSaved.set(false);
    this.samplePages.set(book.samplePages);
    this.alsoPrinted.set(book.alsoPrinted);
    this.linked.set(new Set(book.courses.map((c) => c.id)));
  }
}
