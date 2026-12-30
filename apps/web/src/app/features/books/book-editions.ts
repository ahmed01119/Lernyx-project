import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  type BookDetail,
  type BookEdition,
  EDITION_CHANGES_MAX,
  EDITION_LABEL_MAX,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { BooksApi, type NewEdition } from './books.api';

/**
 * The editions of a book (M9.2): which came out and who reads each, bringing out a new one, and
 * giving it to those who hold an older one. The upload itself shows with the book's file.
 */
@Component({
  selector: 'app-book-editions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, Alert, Button, Icon],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-6 shadow-card' },
  template: `
    @let b = book();
    <div class="flex flex-col gap-1">
      <h2 class="m-0 text-heading font-semibold">{{ 'books.editions.title' | transloco }}</h2>
      <p class="m-0 text-caption text-muted">{{ 'books.editions.hint' | transloco }}</p>
    </div>
    @if (error(); as e) {
      <app-alert>{{ e | transloco }}</app-alert>
    }
    @if (b.editions.length) {
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        @for (e of b.editions; track e.number) {
          <li class="flex flex-wrap items-center gap-3 rounded-row bg-row px-3.5 py-3">
            <div class="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
              <span class="num flex flex-wrap items-center gap-2 text-body font-medium">
                {{ 'books.editions.number' | transloco: { number: e.number } }}
                @if (e.label) {
                  <bdi class="break-words">{{ e.label }}</bdi>
                }
                @if (e.number === b.edition) {
                  <span
                    class="rounded-full bg-positive-soft px-2.5 py-0.5 text-tag font-medium text-positive"
                    >{{ 'books.editions.current' | transloco }}</span
                  >
                }
              </span>
              <span class="num text-caption text-muted">
                {{ e.releasedAt | lxDate }} · {{ e.pageCount ?? 0 | lxCount: 'books.pageCount' }} ·
                {{ e.readers | lxCount: 'books.editions.readers' }}
              </span>
              @if (e.changes) {
                <p class="m-0 text-caption whitespace-pre-line">
                  <bdi>{{ e.changes }}</bdi>
                </p>
              }
            </div>
            @if (e.hasFile && e.number !== b.edition) {
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [loading]="opening() === e.number"
                (click)="open(e)"
              >
                <app-icon name="external-link" [size]="15" />{{ 'books.editions.open' | transloco }}
              </button>
            }
          </li>
        }
      </ul>
    }

    @if (canManage()) {
      @if (behind(); as n) {
        <!-- Holders of older editions, who were not given this one -->
        <div class="flex flex-wrap items-center gap-3 rounded-row bg-row px-3.5 py-3">
          <p class="num m-0 flex-1 basis-56 text-caption">
            {{ n | lxCount: 'books.editions.behind' }}
            @if (confirming()) {
              {{ 'books.editions.giveConfirm' | transloco }}
            }
          </p>
          @if (confirming()) {
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [loading]="giving()"
              (click)="give()"
            >
              {{ 'books.editions.giveYes' | transloco }}
            </button>
            <button
              appButton
              type="button"
              variant="ghost"
              size="sm"
              (click)="confirming.set(false)"
            >
              {{ 'common.cancel' | transloco }}
            </button>
          } @else {
            <button
              appButton
              type="button"
              variant="outline"
              size="sm"
              (click)="confirming.set(true)"
            >
              {{ 'books.editions.give' | transloco }}
            </button>
          }
        </div>
      }

      @if (!adding()) {
        <button
          appButton
          type="button"
          variant="outline"
          size="sm"
          class="self-start"
          [disabled]="uploading()"
          (click)="adding.set(true)"
        >
          <app-icon name="plus" [size]="15" />{{ 'books.editions.add' | transloco }}
        </button>
      } @else {
        <div class="flex flex-col gap-4 border-t border-line pt-4">
          <div class="flex flex-col gap-1.5">
            <label for="edition-label" class="text-caption font-medium">{{
              'books.editions.label' | transloco
            }}</label>
            <input
              #labelBox
              id="edition-label"
              class="lx-input"
              dir="auto"
              [maxLength]="labelMax"
              [value]="label()"
              [placeholder]="'books.editions.labelHint' | transloco"
              (input)="label.set(labelBox.value)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="edition-changes" class="text-caption font-medium">{{
              'books.editions.changes' | transloco
            }}</label>
            <textarea
              #changesBox
              id="edition-changes"
              class="lx-input min-h-20 py-2.5"
              dir="auto"
              rows="3"
              [maxLength]="changesMax"
              [value]="changes()"
              (input)="changes.set(changesBox.value)"
            ></textarea>
            <span class="text-caption text-muted">{{
              'books.editions.changesHint' | transloco
            }}</span>
          </div>
          <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
            <legend class="mb-1.5 p-0 text-caption font-medium">
              {{ 'books.editions.who' | transloco }}
            </legend>
            @for (c of choices; track c.key) {
              <label
                class="flex cursor-pointer items-start gap-2.5 rounded-row bg-row px-3.5 py-3 text-caption"
              >
                <input
                  type="radio"
                  name="edition-who"
                  class="mt-0.5 accent-ink"
                  [checked]="toHolders() === c.value"
                  (change)="toHolders.set(c.value)"
                />
                <span class="flex flex-col gap-0.5">
                  <span class="font-medium">{{ 'books.editions.' + c.key | transloco }}</span>
                  <span class="text-muted">{{
                    'books.editions.' + c.key + 'Hint' | transloco
                  }}</span>
                </span>
              </label>
            }
          </fieldset>
          <p class="m-0 text-caption text-muted">{{ 'books.editions.atOnce' | transloco }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <input
              #fileBox
              id="edition-file"
              type="file"
              class="sr-only"
              tabindex="-1"
              aria-hidden="true"
              accept="application/pdf,.pdf"
              (change)="picked(fileBox)"
            />
            <button
              appButton
              type="button"
              variant="ink"
              size="sm"
              [disabled]="toHolders() === null || uploading()"
              (click)="fileBox.click()"
            >
              <app-icon name="upload" [size]="15" />{{ 'books.editions.upload' | transloco }}
            </button>
            <button appButton type="button" variant="ghost" size="sm" (click)="close()">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </div>
      }
    }
  `,
})
export class BookEditions {
  private readonly api = inject(BooksApi);

  readonly book = input.required<BookDetail>();
  readonly canManage = input.required<boolean>();
  /** A file of this book is on its way already. */
  readonly uploading = input.required<boolean>();
  readonly changed = output<BookDetail>();
  /** The file picked for a new edition, to be uploaded by the page. */
  readonly released = output<{ file: File; edition: NewEdition }>();

  protected readonly labelMax = EDITION_LABEL_MAX;
  protected readonly changesMax = EDITION_CHANGES_MAX;
  protected readonly choices = [
    { key: 'everyone', value: true },
    { key: 'newOnly', value: false },
  ] as const;

  protected readonly adding = signal(false);
  protected readonly label = signal('');
  protected readonly changes = signal('');
  /** Whether holders get it: the teacher has to say, nothing is chosen for them. */
  protected readonly toHolders = signal<boolean | null>(null);
  protected readonly opening = signal<number | null>(null);
  protected readonly confirming = signal(false);
  protected readonly giving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Students still reading an older edition. */
  protected readonly behind = computed(() => {
    const { editions, edition } = this.book();
    return editions.reduce((n, e) => n + (e.number < edition ? e.readers : 0), 0);
  });

  protected picked(box: HTMLInputElement): void {
    const file = box.files?.[0];
    box.value = '';
    const giveToHolders = this.toHolders();
    if (!file || giveToHolders === null) return;
    this.released.emit({
      file,
      edition: { label: this.label().trim(), changes: this.changes().trim(), giveToHolders },
    });
  }

  /** Puts the form away; the page calls it once the upload has started. */
  close(): void {
    this.adding.set(false);
    this.label.set('');
    this.changes.set('');
    this.toHolders.set(null);
  }

  protected async give(): Promise<void> {
    this.giving.set(true);
    this.error.set(null);
    const { id, version } = this.book();
    try {
      this.changed.emit(await this.api.giveEdition(id, version));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
      // Somebody else changed the book: shows it as it is now.
      await this.api.get(id).then(
        (book) => this.changed.emit(book),
        () => undefined,
      );
    } finally {
      this.giving.set(false);
      this.confirming.set(false);
    }
  }

  protected async open({ number }: BookEdition): Promise<void> {
    // Opened before the address arrives, so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    this.opening.set(number);
    this.error.set(null);
    try {
      const { url } = await this.api.editionUrl(this.book().id, number);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.opening.set(null);
    }
  }
}
