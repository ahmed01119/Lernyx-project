import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HelpRequestDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { HelpDeskApi, MyHelpApi } from './help.api';
import { HelpAboutCard, HelpStatusTag, HelpThread } from './help-thread';
import { type ComposedMessage, MessageComposer } from './message-composer';

/**
 * One help request (M4.3): what it is about, the messages, and the reply box. The student opens it
 * at /learn/help/:id, the team at /w/:slug/help/:id (route data `side`).
 */
@Component({
  selector: 'app-help-request-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    HelpAboutCard,
    HelpStatusTag,
    HelpThread,
    MessageComposer,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <a
        [routerLink]="backLink()"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          (side() === 'team' ? 'help.desk.back' : 'help.my.back') | transloco
        }}
      </a>

      @if (missing()) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state icon="chat" [title]="'help.missing' | transloco" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (request(); as r) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex min-w-0 flex-col gap-0.5">
              <h1 class="m-0 text-heading font-semibold break-words">
                <bdi>{{ r.about.title }}</bdi>
              </h1>
              <span class="text-caption text-muted">
                @if (side() === 'team') {
                  <bdi>{{ r.student?.name }}</bdi>
                } @else {
                  <bdi>{{ r.workspace.name }}</bdi>
                }
                ·
                <time class="num" [attr.datetime]="r.createdAt">{{ r.createdAt | lxDate }}</time>
              </span>
            </div>
            <app-help-status [status]="r.status" [side]="side()" />
          </div>
          <app-help-about [about]="r.about" />
          <app-help-thread [request]="r" [side]="side()" [pictureUrl]="pictureUrl" />
        </section>

        @if (r.status === 'CLOSED') {
          <p
            class="m-0 flex items-center gap-2 rounded-row bg-card px-4 py-3 text-caption text-muted shadow-card"
          >
            <app-icon name="lock" [size]="15" />
            {{ (r.closedByTimer ? 'help.closedByTimer' : 'help.closed') | transloco }}
            @if (side() === 'student') {
              {{ 'help.askAgain' | transloco }}
            }
          </p>
        } @else {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
            @if (canReply()) {
              <h2 class="m-0 text-body font-semibold">
                {{ (side() === 'team' ? 'help.desk.answer' : 'help.reply') | transloco }}
              </h2>
              <app-message-composer
                [busy]="busy()"
                [error]="error()"
                [placeholder]="
                  side() === 'team' ? 'help.desk.placeholder' : 'help.replyPlaceholder'
                "
                (send)="reply($event)"
              >
                @if (canClose()) {
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [disabled]="busy()"
                    (click)="close()"
                  >
                    <app-icon name="check" [size]="15" />{{
                      (side() === 'team' ? 'help.desk.close' : 'help.solved') | transloco
                    }}
                  </button>
                }
              </app-message-composer>
            } @else {
              @if (error(); as e) {
                <app-alert>{{ e | transloco }}</app-alert>
              }
              <div class="flex flex-wrap items-center gap-3">
                <span class="text-caption text-muted">{{ 'help.desk.viewOnly' | transloco }}</span>
                @if (canClose()) {
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    [loading]="busy()"
                    (click)="close()"
                  >
                    {{ 'help.desk.close' | transloco }}
                  </button>
                }
              </div>
            }
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      }
    </div>
  `,
})
export class HelpRequestPage {
  private readonly mine = inject(MyHelpApi);
  private readonly desk = inject(HelpDeskApi);
  private readonly workspace = inject(WorkspaceContext);

  readonly id = input.required<string>();
  /** Route data: who reads it. */
  readonly side = input<'student' | 'team'>('student');

  protected readonly request = signal<HelpRequestDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly composer = viewChild(MessageComposer);

  protected readonly backLink = computed(() =>
    this.side() === 'team'
      ? `/w/${this.workspace.access()?.workspace.slug ?? ''}/help`
      : '/learn/help',
  );
  protected readonly canReply = computed(
    () => this.side() === 'student' || this.workspace.can('support.ticket.reply'),
  );
  protected readonly canClose = computed(
    () => this.side() === 'student' || this.workspace.can('support.ticket.close'),
  );
  protected readonly pictureUrl = (id: string, messageId: string): Promise<string> =>
    this.side() === 'team'
      ? this.desk.pictureUrl(id, messageId)
      : this.mine.pictureUrl(id, messageId);

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.missing.set(false);
    try {
      this.request.set(
        this.side() === 'team'
          ? await this.desk.detail(this.id())
          : await this.mine.detail(this.id()),
      );
    } catch (err) {
      const e = toApiError(err);
      if (e.status === 404) this.missing.set(true);
      else this.loadError.set(e.messageKey);
    }
  }

  protected async reply(message: ComposedMessage): Promise<void> {
    await this.act(async () => {
      const id = this.id();
      const next =
        this.side() === 'team'
          ? await this.desk.reply(id, message.body, message.picture)
          : await this.mine.reply(id, message.body, message.picture);
      this.composer()?.reset();
      return next;
    });
  }

  protected async close(): Promise<void> {
    await this.act(() =>
      this.side() === 'team' ? this.desk.close(this.id()) : this.mine.close(this.id()),
    );
  }

  private async act(fn: () => Promise<HelpRequestDetail>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.request.set(await fn());
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
