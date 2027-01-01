import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TeamConversation } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AssistantAnswer } from './assistant-answer';
import { AssistantApi } from './assistant.api';

/** One conversation of a student with the assistant, for reading (M10.4b). */
@Component({
  selector: 'app-assistant-conversation-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    AssistantAnswer,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'assistant.talks.back' | transloco
        }}
      </a>
      @if (missing()) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state icon="chat" [title]="'errors.ASSISTANT_NOT_FOUND' | transloco" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(id())" />
        </section>
      } @else if (talk(); as t) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
          <header class="flex flex-col gap-0.5">
            <h1 class="m-0 text-heading font-semibold break-words">
              @if (canSeeStudent()) {
                <a
                  [routerLink]="'/w/' + slug() + '/students/' + t.student.id"
                  class="text-fg underline-offset-2 hover:underline"
                  ><bdi>{{ t.student.name }}</bdi></a
                >
              } @else {
                <bdi>{{ t.student.name }}</bdi>
              }
            </h1>
            <span class="text-tag text-muted">
              <bdi>{{ t.lessonTitle }}</bdi> · <bdi>{{ t.courseTitle }}</bdi> ·
              <time class="num" [attr.datetime]="t.lastAt">{{ t.lastAt | lxDate }}</time>
            </span>
          </header>
          @if (t.concern; as why) {
            <app-alert>
              <strong class="block">{{ 'assistant.concern.' + why | transloco }}</strong>
              {{ 'assistant.talks.concern' | transloco }}
            </app-alert>
          }
          <ol class="m-0 flex list-none flex-col gap-4 p-0">
            @for (q of t.thread; track q.id) {
              <li class="flex flex-col gap-2">
                <p
                  class="m-0 max-w-[85%] self-end rounded-row bg-ink px-3.5 py-2 text-caption break-words whitespace-pre-line text-on-ink"
                  dir="auto"
                >
                  {{ q.body }}
                </p>
                <div class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-3">
                  <span class="text-tag font-semibold text-muted">{{
                    'assistant.talks.seen' | transloco
                  }}</span>
                  <app-assistant-answer [question]="q" [ownerTold]="true" />
                  @if (q.reported || (q.ticketId && canOpenHelp())) {
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-tag">
                      @if (q.reported; as why) {
                        <span class="font-semibold text-accent-text">{{
                          'assistant.talks.report.' + why | transloco
                        }}</span>
                      }
                      @if (canOpenHelp() && q.ticketId; as ticket) {
                        <a
                          [routerLink]="'/w/' + slug() + '/help/' + ticket"
                          class="font-medium text-fg"
                          >{{ 'assistant.talks.request' | transloco }}</a
                        >
                      }
                    </div>
                  }
                </div>
              </li>
            }
          </ol>
        </section>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class AssistantConversationPage {
  private readonly api = inject(AssistantApi);
  private readonly workspace = inject(WorkspaceContext);

  /** Route parameter. */
  readonly id = input.required<string>();
  protected readonly talk = signal<TeamConversation | null>(null);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly slug = computed(() => this.workspace.access()?.workspace.slug ?? '');
  protected readonly canSeeStudent = computed(() => this.workspace.can('students.view'));
  protected readonly canOpenHelp = computed(() => this.workspace.can('support.ticket.view'));

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected async load(id: string): Promise<void> {
    this.talk.set(null);
    this.missing.set(false);
    this.loadError.set(null);
    try {
      const talk = await this.api.conversation(id);
      if (id === this.id()) this.talk.set(talk);
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    }
  }
}
