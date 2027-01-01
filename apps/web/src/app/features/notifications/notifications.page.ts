import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { NotificationItem } from '@edu/shared';
import { toApiError } from '../../core/api/api-error';
import { NATIVE_APP } from '../../core/native/native-app';
import { Button } from '../../shared/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { NotificationRow } from './notification-row';
import { NotificationsApi } from './notifications.api';

/** Every notification of the signed-in person (M4.2), newest first, 20 at a time. */
@Component({
  selector: 'app-notifications-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button, EmptyState, ErrorState, SkeletonRows, NotificationRow],
  template: `
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'notifications.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ subtitle | transloco }}</p>
        </div>
        @if (api.unread()) {
          <button appButton type="button" variant="outline" size="sm" (click)="readAll()">
            {{ 'notifications.readAll' | transloco }}
          </button>
        }
      </div>

      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (items(); as list) {
          @if (list.length === 0) {
            <app-empty-state
              icon="bell"
              [title]="'notifications.empty' | transloco"
              [body]="emptyHint | transloco"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (item of list; track item.id) {
                <li>
                  <button
                    type="button"
                    (click)="open(item)"
                    class="w-full rounded-row border-0 bg-transparent p-3 text-start hover:bg-row"
                  >
                    <app-notification-row [item]="item" />
                  </button>
                </li>
              }
            </ul>
            @if (cursor()) {
              <div class="flex justify-center p-3">
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [loading]="loadingMore()"
                  (click)="more()"
                >
                  {{ 'notifications.more' | transloco }}
                </button>
              </div>
            }
          }
        } @else {
          <div class="p-2"><app-skeleton-rows [rows]="5" /></div>
        }
      </section>
    </div>
  `,
})
export class NotificationsPage {
  protected readonly api = inject(NotificationsApi);
  private readonly native = inject(NATIVE_APP);
  /** The app sells nothing and has no receipts (D124). */
  protected readonly subtitle = this.native ? 'app.newsSubtitle' : 'notifications.subtitle';
  protected readonly emptyHint = this.native ? 'app.newsEmpty' : 'notifications.emptyHint';
  private readonly router = inject(Router);

  protected readonly items = signal<NotificationItem[] | null>(null);
  protected readonly cursor = signal<string | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadingMore = signal(false);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.items.set(null);
    try {
      const page = await this.api.page();
      this.items.set(page.data);
      this.cursor.set(page.nextCursor);
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  protected async more(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor) return;
    this.loadingMore.set(true);
    try {
      const page = await this.api.page(cursor);
      this.items.update((list) => [...(list ?? []), ...page.data]);
      this.cursor.set(page.nextCursor);
    } catch {
      // The button stays; trying again asks for the same page.
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected async readAll(): Promise<void> {
    await this.api.markRead();
    this.items.update((list) => list?.map((i) => ({ ...i, read: true })) ?? null);
  }

  protected async open(item: NotificationItem): Promise<void> {
    if (!item.read) {
      this.items.update(
        (list) => list?.map((i) => (i.id === item.id ? { ...i, read: true } : i)) ?? null,
      );
      void this.api.markRead([item.id]).catch(() => undefined);
    }
    if (item.link) await this.router.navigateByUrl(item.link);
  }
}
