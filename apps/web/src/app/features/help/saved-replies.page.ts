import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type ReplyDraftsState, SAVED_REPLY_LIMITS, type SavedReply } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ReplyDraftsApi, SavedRepliesApi } from './help.api';

/**
 * The team's saved replies (M4.3b-2, D93), /w/:slug/help/replies. Everyone on the team reads
 * them; the teacher and holders of `support.ticket.assign` add, change and delete them.
 */
@Component({
  selector: 'app-saved-replies-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <a
        [routerLink]="backLink()"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'help.desk.back' | transloco
        }}
      </a>
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'help.saved.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'help.saved.subtitle' | transloco }}</p>
      </div>

      @if (canManage()) {
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="m-0 text-body font-semibold">
              {{ (editingId() ? 'help.saved.edit' : 'help.saved.add') | transloco }}
            </h2>
            <span class="num text-tag text-muted"
              >{{ replies().length | lxNumber }} / {{ limits.perWorkspace | lxNumber }}</span
            >
          </div>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'help.saved.name' | transloco }}</span>
            <input
              class="lx-input"
              [maxLength]="limits.title"
              [placeholder]="'help.saved.namePlaceholder' | transloco"
              [value]="title()"
              (input)="title.set($any($event.target).value)"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'help.saved.words' | transloco }}</span>
            <textarea
              class="lx-input min-h-[120px]"
              rows="5"
              [maxLength]="limits.body"
              [placeholder]="'help.saved.wordsPlaceholder' | transloco"
              [value]="body()"
              (input)="body.set($any($event.target).value)"
            ></textarea>
            <span class="text-tag text-muted">{{ 'help.saved.nameHint' | transloco }}</span>
          </label>
          @if (error(); as e) {
            <app-alert>{{ e | transloco: { n: limits.perWorkspace } }}</app-alert>
          }
          <div class="flex flex-wrap items-center gap-2">
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [disabled]="!valid()"
              [loading]="busy() === 'save'"
              (click)="save()"
            >
              {{ 'help.saved.save' | transloco }}
            </button>
            @if (editingId()) {
              <button appButton type="button" variant="ghost" size="sm" (click)="clear()">
                {{ 'common.cancel' | transloco }}
              </button>
            }
          </div>
        </section>
      }

      <section class="rounded-card bg-card p-2 shadow-card">
        @if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else if (loaded()) {
          @if (!replies().length) {
            <app-empty-state
              icon="bolt"
              [title]="'help.saved.empty' | transloco"
              [body]="(canManage() ? 'help.saved.emptyHint' : 'help.saved.emptyAsk') | transloco"
            />
          } @else {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (r of replies(); track r.id) {
                <li class="flex flex-col gap-2 rounded-row p-3 hover:bg-row">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <bdi class="text-caption font-semibold">{{ r.title }}</bdi>
                    @if (canManage()) {
                      <span class="flex flex-wrap items-center gap-1">
                        @if (deleting() === r.id) {
                          <span class="text-tag text-accent-text">{{
                            'help.saved.deleteConfirm' | transloco
                          }}</span>
                          <button
                            appButton
                            type="button"
                            variant="accent"
                            size="sm"
                            [loading]="busy() === r.id"
                            (click)="remove(r)"
                          >
                            {{ 'help.saved.delete' | transloco }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="deleting.set(null)"
                          >
                            {{ 'common.cancel' | transloco }}
                          </button>
                        } @else {
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="edit(r)"
                          >
                            <app-icon name="pencil" [size]="14" />{{
                              'help.saved.editShort' | transloco
                            }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="deleting.set(r.id)"
                          >
                            <app-icon name="trash" [size]="14" />{{
                              'help.saved.delete' | transloco
                            }}
                          </button>
                        }
                      </span>
                    }
                  </div>
                  <p
                    class="m-0 line-clamp-4 text-caption break-words whitespace-pre-line text-muted"
                  >
                    <bdi>{{ r.body }}</bdi>
                  </p>
                </li>
              }
            </ul>
          }
        } @else {
          <div class="p-2"><app-skeleton-rows [rows]="4" /></div>
        }
      </section>

      <!-- Drafting replies with AI: the owner's choice, off until then (D121). -->
      @if (drafts(); as d) {
        @if (d.available) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="m-0 text-body font-semibold">{{ 'help.draft.title' | transloco }}</h2>
              <span
                class="rounded-full px-2.5 py-0.5 text-tag font-semibold"
                [class]="d.enabled ? 'bg-positive-soft text-positive' : 'bg-row text-muted'"
                >{{ (d.enabled ? 'help.draft.on' : 'help.draft.off') | transloco }}</span
              >
            </div>
            <p class="m-0 text-caption">{{ 'help.draft.body' | transloco }}</p>
            <p class="m-0 text-tag text-muted">{{ 'help.draft.privacy' | transloco }}</p>
            @if (d.enabled) {
              <p class="num m-0 text-tag text-muted">
                {{ 'help.draft.left' | transloco: { n: (d.left | lxNumber) } }}
              </p>
            }
            @if (draftsError(); as e) {
              <app-alert>{{ e | transloco }}</app-alert>
            }
            @if (isOwner()) {
              <button
                appButton
                type="button"
                class="self-start"
                size="sm"
                [variant]="d.enabled ? 'outline' : 'ink'"
                [loading]="busy() === 'drafts'"
                (click)="turnDrafts(!d.enabled)"
              >
                {{ (d.enabled ? 'help.draft.turnOff' : 'help.draft.turnOn') | transloco }}
              </button>
            } @else {
              <p class="m-0 text-tag text-muted">{{ 'help.draft.ownerOnly' | transloco }}</p>
            }
          </section>
        }
      }
    </div>
  `,
})
export class SavedRepliesPage {
  private readonly api = inject(SavedRepliesApi);
  private readonly replyDrafts = inject(ReplyDraftsApi);
  private readonly workspace = inject(WorkspaceContext);

  protected readonly limits = SAVED_REPLY_LIMITS;
  protected readonly replies = signal<SavedReply[]>([]);
  protected readonly loaded = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly title = signal('');
  protected readonly body = signal('');
  protected readonly editingId = signal<string | null>(null);
  protected readonly deleting = signal<string | null>(null);
  /** 'save', 'drafts', or the id of the reply being deleted. */
  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly drafts = signal<ReplyDraftsState | null>(null);
  protected readonly draftsError = signal<string | null>(null);
  protected readonly isOwner = computed(() => !!this.workspace.access()?.workspace.isOwner);

  protected readonly canManage = computed(() => this.workspace.can('support.ticket.assign'));
  protected readonly valid = computed(
    () => !!this.title().trim() && !!this.body().trim() && !this.busy(),
  );
  protected readonly backLink = computed(
    () => `/w/${this.workspace.access()?.workspace.slug ?? ''}/help`,
  );

  constructor() {
    void this.load();
    void this.loadDrafts();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.replies.set(await this.api.list());
      this.loaded.set(true);
    } catch (err) {
      this.loadError.set(toApiError(err).messageKey);
    }
  }

  private async loadDrafts(): Promise<void> {
    if (!this.workspace.can('support.ticket.reply')) return;
    this.drafts.set(await this.replyDrafts.state().catch(() => null));
  }

  protected async turnDrafts(enabled: boolean): Promise<void> {
    this.busy.set('drafts');
    this.draftsError.set(null);
    try {
      await this.replyDrafts.turn(enabled);
      this.drafts.update((d) => d && { ...d, enabled });
    } catch (err) {
      this.draftsError.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected edit(reply: SavedReply): void {
    this.editingId.set(reply.id);
    this.title.set(reply.title);
    this.body.set(reply.body);
    this.error.set(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  protected clear(): void {
    this.editingId.set(null);
    this.title.set('');
    this.body.set('');
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    if (!this.valid()) return;
    const input = { title: this.title().trim(), body: this.body().trim() };
    const id = this.editingId();
    this.busy.set('save');
    this.error.set(null);
    try {
      const saved = id ? await this.api.update(id, input) : await this.api.create(input);
      this.replies.update((all) =>
        [...all.filter((r) => r.id !== saved.id), saved].sort((a, b) =>
          a.title.localeCompare(b.title),
        ),
      );
      this.clear();
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async remove(reply: SavedReply): Promise<void> {
    this.busy.set(reply.id);
    try {
      await this.api.remove(reply.id);
      this.replies.update((all) => all.filter((r) => r.id !== reply.id));
      if (this.editingId() === reply.id) this.clear();
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
      this.deleting.set(null);
    }
  }
}
