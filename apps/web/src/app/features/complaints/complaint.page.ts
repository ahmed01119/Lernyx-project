import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ComplaintDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { HelpStatusTag, HelpThread } from '../help/help-thread';
import { type ComposedMessage, MessageComposer } from '../help/message-composer';
import { type ComplaintSide, ComplaintsApi } from './complaints.api';

/**
 * One complaint as a conversation (M6.4): for whoever sent it, and for the team at
 * /w/:slug/complaints/:id (route data `side`).
 */
@Component({
  selector: 'app-complaint-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    Alert,
    Button,
    ErrorState,
    SkeletonRows,
    HelpStatusTag,
    HelpThread,
    MessageComposer,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <a routerLink=".." class="self-start text-caption font-medium text-muted">{{
        'complaints.back' | transloco
      }}</a>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(id())" />
        </section>
      } @else if (complaint(); as c) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex min-w-0 flex-col gap-0.5">
              <h1 class="m-0 flex flex-wrap items-center gap-2 text-heading font-semibold">
                <bdi>{{ c.sender ?? c.workspace.name }}</bdi>
                <app-help-status
                  [status]="c.status"
                  [side]="side() === 'team' ? 'team' : 'student'"
                  words="complaints.status"
                />
              </h1>
              <span class="text-caption text-muted">
                {{ 'complaints.topic.' + c.topic | transloco }}
                @if (c.child; as child) {
                  · {{ 'complaints.about' | transloco }} <bdi>{{ child }}</bdi>
                }
              </span>
            </div>
            @if (c.status !== 'CLOSED') {
              @if (closing()) {
                <span class="flex items-center gap-2">
                  <button appButton type="button" size="sm" [loading]="busy()" (click)="close()">
                    {{ 'complaints.confirmClose' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    (click)="closing.set(false)"
                  >
                    {{ 'common.cancel' | transloco }}
                  </button>
                </span>
              } @else {
                <button
                  appButton
                  type="button"
                  size="sm"
                  variant="outline"
                  (click)="closing.set(true)"
                >
                  {{ 'complaints.close' | transloco }}
                </button>
              }
            }
          </div>

          <app-help-thread
            [requestId]="c.id"
            [messages]="c.thread"
            [side]="side() === 'team' ? 'team' : 'student'"
            [pictureUrl]="pictureUrl"
          />

          @if (c.status === 'CLOSED') {
            <p class="m-0 border-t border-line pt-4 text-caption text-muted">
              {{ (c.closedByTimer ? 'complaints.closedByTimer' : 'complaints.closed') | transloco }}
            </p>
            @if (error(); as e) {
              <app-alert>{{ e | transloco }}</app-alert>
            }
          } @else {
            <app-message-composer
              class="border-t border-line pt-4"
              placeholder="complaints.reply"
              [busy]="busy()"
              [error]="error()"
              (send)="reply($event)"
            />
          }
        </section>
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class ComplaintPage {
  private readonly api = inject(ComplaintsApi);

  readonly id = input.required<string>();
  readonly side = input.required<ComplaintSide>();
  protected readonly complaint = signal<ComplaintDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly closing = signal(false);
  private readonly composer = viewChild(MessageComposer);

  protected readonly pictureUrl = (id: string, messageId: string) =>
    this.api.pictureUrl(this.side(), id, messageId);

  constructor() {
    effect(() => void this.load(this.id()));
  }

  protected async load(id: string): Promise<void> {
    this.loadError.set(null);
    this.error.set(null);
    this.closing.set(false);
    this.complaint.set(null);
    try {
      const complaint = await this.api.detail(this.side(), id);
      if (id === this.id()) this.complaint.set(complaint);
    } catch (e) {
      if (id === this.id()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async reply(message: ComposedMessage): Promise<void> {
    const sent = await this.act(() =>
      this.api.reply(this.side(), this.id(), message.body, message.picture),
    );
    if (sent) this.composer()?.reset();
  }

  protected async close(): Promise<void> {
    await this.act(() => this.api.close(this.side(), this.id()));
    this.closing.set(false);
  }

  private async act(call: () => Promise<ComplaintDetail>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.complaint.set(await call());
      return true;
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
