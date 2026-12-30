import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  Injector,
  input,
  PLATFORM_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  type HelpRequestDetail,
  type HelpRequestSummary,
  type HelpTeamMember,
  type HelpUpdates,
  REPLY_DRAFT_LIMITS,
  REPLY_GAP,
  type ReplyDraft,
  type ReplyDraftsState,
  type SavedReply,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ChatComposer } from './chat-composer';
import { HelpDeskApi, MyHelpApi, ReplyDraftsApi, SavedRepliesApi } from './help.api';
import { type ChatMessage, HelpAboutCard, HelpStatusTag, HelpThread } from './help-thread';
import type { ComposedMessage } from './message-composer';

/** How often an open conversation asks for new messages. */
const POLL_MS = 15_000;
/** Within this distance of the bottom, new messages scroll into view by themselves. */
const STICK_PX = 96;

/**
 * One help request as a conversation (M4.3): the title and status on top, what it is about folded
 * under them, the messages in their own scrolling area, and the writing bar at the bottom. New
 * messages are asked for every few seconds while the page is open and seen. The student opens it
 * at /learn/help/:id, the team at /w/:slug/help/:id (route data `side`).
 */
@Component({
  selector: 'app-help-request-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    HelpAboutCard,
    HelpStatusTag,
    HelpThread,
    ChatComposer,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-3">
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
        <section
          class="flex h-[calc(100dvh-15rem)] min-h-[28rem] flex-col overflow-hidden rounded-card bg-card shadow-card md:h-[calc(100dvh-11rem)]"
        >
          <header class="flex flex-col gap-3 border-b border-line px-4 py-3 sm:px-5">
            <div class="flex items-start justify-between gap-3">
              <div class="flex min-w-0 flex-col gap-0.5">
                <h1 class="m-0 text-body font-semibold break-words">
                  <bdi>{{ r.about.title }}</bdi>
                </h1>
                <span class="text-tag text-muted">
                  @if (side() === 'team' && r.student && canSeeStudent()) {
                    <a
                      [routerLink]="'/w/' + slug() + '/students/' + r.student.id"
                      class="text-muted underline-offset-2 hover:text-fg hover:underline"
                      ><bdi>{{ r.student.name }}</bdi></a
                    >
                  } @else if (side() === 'team') {
                    <bdi>{{ r.student?.name }}</bdi>
                  } @else {
                    <bdi>{{ r.workspace.name }}</bdi>
                  }
                  ·
                  <time class="num" [attr.datetime]="r.createdAt">{{ r.createdAt | lxDate }}</time>
                </span>
              </div>
              <div class="flex flex-none items-center gap-2">
                <app-help-status [status]="r.status" [side]="side()" />
                @if (r.status !== 'CLOSED' && canClose()) {
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [disabled]="busy()"
                    (click)="close()"
                  >
                    <app-icon name="check" [size]="15" /><span class="hidden sm:inline">{{
                      (side() === 'team' ? 'help.desk.close' : 'help.solved') | transloco
                    }}</span>
                    <span class="sr-only sm:hidden">{{
                      (side() === 'team' ? 'help.desk.close' : 'help.solved') | transloco
                    }}</span>
                  </button>
                }
              </div>
            </div>
            @if (side() === 'team' && r.status !== 'CLOSED') {
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                @if (canAssign() && members().length) {
                  <label class="flex items-center gap-1.5 text-tag text-muted">
                    <app-icon name="user" [size]="13" />{{ 'help.desk.holder' | transloco }}
                    <select
                      class="lx-input h-8 w-auto min-w-[150px] py-0 text-tag"
                      [value]="r.assignee?.id ?? ''"
                      [disabled]="busy()"
                      (change)="assign($any($event.target).value)"
                    >
                      <option value="" [selected]="!r.assignee">
                        {{ 'help.desk.free' | transloco }}
                      </option>
                      @for (m of members(); track m.id) {
                        <option [value]="m.id" [selected]="m.id === r.assignee?.id">
                          {{ m.name
                          }}{{ m.isOwner ? ' · ' + ('help.desk.teacher' | transloco) : '' }}
                        </option>
                      }
                    </select>
                  </label>
                } @else {
                  <span class="flex items-center gap-1.5 text-tag text-muted">
                    <app-icon name="user" [size]="13" />
                    @if (r.assignee; as who) {
                      {{ 'help.desk.with' | transloco }} <bdi>{{ who.name }}</bdi>
                    } @else {
                      {{ 'help.desk.free' | transloco }}
                    }
                  </span>
                }
                @if (r.escalated) {
                  <span
                    class="rounded-full bg-row px-2.5 py-0.5 text-tag font-semibold text-muted"
                    >{{ 'help.desk.escalated' | transloco }}</span
                  >
                }
                <span class="ms-auto flex flex-wrap items-center gap-1 whitespace-nowrap">
                  @if (canTake()) {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [disabled]="busy()"
                      (click)="claim()"
                    >
                      <app-icon name="check" [size]="15" />{{ 'help.desk.claim' | transloco }}
                    </button>
                  }
                  @if (canEscalate()) {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [disabled]="busy()"
                      [attr.aria-expanded]="escalating()"
                      (click)="escalating.set(!escalating())"
                    >
                      <app-icon name="arrow-back" [size]="15" class="ltr:-scale-x-100" />{{
                        'help.desk.escalate' | transloco
                      }}
                    </button>
                  }
                </span>
              </div>
              @if (escalating()) {
                <div class="flex flex-col gap-2 rounded-row bg-row p-3">
                  <label class="text-tag font-semibold" for="escalate-note">{{
                    'help.desk.escalateNote' | transloco
                  }}</label>
                  <textarea
                    id="escalate-note"
                    class="lx-input min-h-[72px] bg-card"
                    rows="2"
                    [maxLength]="2000"
                    [placeholder]="'help.desk.escalatePlaceholder' | transloco"
                    [value]="escalateNote()"
                    (input)="escalateNote.set($any($event.target).value)"
                  ></textarea>
                  <div class="flex flex-wrap items-center gap-2">
                    <button
                      appButton
                      type="button"
                      variant="accent"
                      size="sm"
                      [loading]="busy()"
                      (click)="escalate()"
                    >
                      {{ 'help.desk.escalateSend' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [disabled]="busy()"
                      (click)="escalating.set(false)"
                    >
                      {{ 'common.cancel' | transloco }}
                    </button>
                    <span class="text-tag text-muted">{{
                      'help.desk.escalateHint' | transloco
                    }}</span>
                  </div>
                </div>
              }
            }
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="flex min-w-0 items-center gap-2 rounded-full border-0 bg-row px-3 py-1.5 text-tag text-muted hover:text-fg"
                [attr.aria-expanded]="details()"
                aria-controls="help-about"
                (click)="details.set(!details())"
              >
                <app-icon [name]="r.about.kind === 'LESSON' ? 'film' : 'exam'" [size]="14" />
                <span class="min-w-0 truncate"
                  >{{ 'help.about.' + r.about.kind | transloco }} ·
                  <bdi>{{ r.about.courseTitle }}</bdi></span
                >
                <app-icon [name]="details() ? 'chevron-up' : 'chevron-down'" [size]="14" />
              </button>
              @if (side() === 'team' && r.others > 0) {
                <button
                  type="button"
                  class="flex items-center gap-2 rounded-full border-0 bg-row px-3 py-1.5 text-tag text-muted hover:text-fg"
                  [attr.aria-expanded]="showOthers()"
                  aria-controls="help-others"
                  (click)="toggleOthers()"
                >
                  <app-icon name="clock" [size]="14" />
                  {{ 'help.others.button' | transloco: { n: (r.others | lxNumber) } }}
                  <app-icon [name]="showOthers() ? 'chevron-up' : 'chevron-down'" [size]="14" />
                </button>
              }
            </div>
            @if (details()) {
              <app-help-about id="help-about" [about]="r.about" />
            }
            @if (showOthers()) {
              <div id="help-others" class="rounded-row bg-row p-1.5">
                @if (others(); as list) {
                  <ul class="m-0 flex max-h-56 list-none flex-col overflow-y-auto p-0">
                    @for (o of list; track o.id) {
                      <li>
                        <a
                          [routerLink]="backLink() + '/' + o.id"
                          class="flex items-center gap-3 rounded-[12px] px-3 py-2 text-fg no-underline hover:bg-card"
                        >
                          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                            <bdi class="truncate text-caption font-medium">{{ o.about.title }}</bdi>
                            <span class="truncate text-tag text-muted"
                              ><bdi>{{ o.preview }}</bdi></span
                            >
                          </span>
                          <app-help-status [status]="o.status" side="team" />
                          <time
                            class="num flex-none text-tag text-muted"
                            [attr.datetime]="o.createdAt"
                            >{{ o.createdAt | lxDate }}</time
                          >
                        </a>
                      </li>
                    }
                  </ul>
                } @else {
                  <app-skeleton-rows [rows]="2" />
                }
              </div>
            }
          </header>

          <div class="relative min-h-0 flex-1">
            <div
              #scroller
              class="h-full overflow-y-auto overscroll-contain px-3 py-4 sm:px-5"
              role="log"
              [attr.aria-label]="'help.chat.log' | transloco"
              (scroll)="scrolled()"
            >
              <app-help-thread
                [requestId]="r.id"
                [messages]="shown()"
                [events]="r.events"
                [side]="side()"
                [pictureUrl]="pictureUrl"
                (grew)="keepDown()"
              />
              @if (r.status === 'CLOSED' && side() === 'student') {
                <p
                  class="mx-auto mt-5 mb-1 flex max-w-md items-start gap-2 rounded-row bg-row px-4 py-2.5 text-caption text-muted"
                >
                  <app-icon name="lock" [size]="15" class="mt-0.5 flex-none" />
                  <span>
                    {{ (r.closedByTimer ? 'help.closedByTimer' : 'help.closed') | transloco }}
                    @if (side() === 'student') {
                      {{ 'help.askAgain' | transloco }}
                    }
                  </span>
                </p>
              }
            </div>
            @if (newBelow()) {
              <button
                type="button"
                class="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-1.5 rounded-full border-0 bg-ink px-3.5 py-1.5 text-tag font-medium text-on-ink shadow-card"
                (click)="scrollDown()"
              >
                <app-icon name="chevron-down" [size]="14" />{{
                  'help.chat.newMessages' | transloco
                }}
              </button>
            }
          </div>

          @if (r.status !== 'CLOSED') {
            <footer class="border-t border-line px-3 py-3 sm:px-4">
              @if (canReply()) {
                @if (side() === 'team') {
                  <div class="mb-2 flex flex-wrap items-center justify-between gap-1">
                    <div
                      class="flex gap-1"
                      role="group"
                      [attr.aria-label]="'help.note.mode' | transloco"
                    >
                      @for (m of modes; track m) {
                        <button
                          type="button"
                          class="flex items-center gap-1.5 rounded-full border-0 px-3 py-1 text-tag font-medium"
                          [class]="
                            mode() === m
                              ? m === 'note'
                                ? 'bg-accent-soft text-accent-text'
                                : 'bg-ink text-on-ink'
                              : 'bg-transparent text-muted hover:bg-row hover:text-fg'
                          "
                          [attr.aria-pressed]="mode() === m"
                          (click)="mode.set(m)"
                        >
                          @if (m === 'note') {
                            <app-icon name="lock" [size]="12" />
                          }
                          {{ 'help.note.' + m | transloco }}
                        </button>
                      }
                    </div>
                    @if (canDraft()) {
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [loading]="drafting()"
                        [disabled]="busy()"
                        (click)="draft()"
                      >
                        <app-icon name="pencil" [size]="14" />{{
                          (drafting() ? 'help.draft.writing' : 'help.draft.ask') | transloco
                        }}
                      </button>
                    }
                  </div>
                  @if (mode() === 'reply') {
                    @if (draftError(); as e) {
                      <app-alert class="mb-2">{{
                        e | transloco: { limit: draftLimits.perMonth }
                      }}</app-alert>
                    }
                    @if (drafted(); as d) {
                      <div
                        class="mb-2 flex flex-col gap-1 rounded-row bg-row px-3 py-2.5 text-tag"
                        role="status"
                      >
                        <strong class="font-semibold">{{ 'help.draft.check' | transloco }}</strong>
                        @if (d.ownKnowledge) {
                          <span>{{ 'help.draft.ownKnowledge' | transloco }}</span>
                        }
                        @if (d.unseenPicture) {
                          <span>{{ 'help.draft.unseenPicture' | transloco }}</span>
                        }
                        @if (d.unseenQuestion) {
                          <span>{{ 'help.draft.unseenQuestion' | transloco }}</span>
                        }
                        <span class="num text-muted">{{
                          'help.draft.left' | transloco: { n: (d.left | lxNumber) }
                        }}</span>
                      </div>
                    }
                  }
                }
                <app-chat-composer
                  [busy]="busy()"
                  [error]="error()"
                  [pictures]="mode() === 'reply'"
                  [savedReplies]="side() === 'team' && mode() === 'reply' ? savedReplies() : null"
                  [studentName]="r.student?.name ?? ''"
                  [manageLink]="canAssign() ? manageLink() : null"
                  [placeholder]="
                    mode() === 'note'
                      ? 'help.note.placeholder'
                      : side() === 'team'
                        ? 'help.desk.placeholder'
                        : 'help.replyPlaceholder'
                  "
                  [gap]="mode() === 'reply' && drafted() ? gapMark : null"
                  (send)="reply($event)"
                  (cleared)="drafted.set(null)"
                />
              } @else {
                @if (error(); as e) {
                  <app-alert class="mb-2">{{ e | transloco }}</app-alert>
                }
                <p class="m-0 px-1 text-caption text-muted">
                  {{ 'help.desk.viewOnly' | transloco }}
                </p>
              }
            </footer>
          }
        </section>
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
  private readonly saved = inject(SavedRepliesApi);
  private readonly desk = inject(HelpDeskApi);
  private readonly replyDrafts = inject(ReplyDraftsApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);

  readonly id = input.required<string>();
  /** Route data: who reads it. */
  readonly side = input<'student' | 'team'>('student');

  protected readonly request = signal<HelpRequestDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the request is about, folded under the title. */
  protected readonly details = signal(false);
  /** New messages came while the reader was scrolled up. */
  protected readonly newBelow = signal(false);
  /** The message on its way, shown at once. */
  private readonly pending = signal<ChatMessage | null>(null);
  private readonly composer = viewChild(ChatComposer);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  /** The reader is at the bottom: new messages scroll into view. */
  private stick = true;

  // The team's tools (M4.3b).
  protected readonly modes = ['reply', 'note'] as const;
  /** The writing bar answers the student, or leaves a note for the team. */
  protected readonly mode = signal<'reply' | 'note'>('reply');
  protected readonly members = signal<HelpTeamMember[]>([]);
  /** The team's saved replies, loaded once (M4.3b-2). */
  protected readonly savedReplies = signal<SavedReply[]>([]);

  // A reply drafted with AI (M10.3b, D121): it lands in the writing bar, and is sent by hand.
  private readonly drafts = signal<ReplyDraftsState | null>(null);
  protected readonly drafting = signal(false);
  /** The draft in the writing bar, until it is sent or deleted. */
  protected readonly drafted = signal<ReplyDraft | null>(null);
  protected readonly draftError = signal<string | null>(null);
  protected readonly draftLimits = REPLY_DRAFT_LIMITS;
  protected readonly gapMark = REPLY_GAP;
  protected readonly canDraft = computed(
    () => this.mode() === 'reply' && !!this.drafts()?.enabled && this.request()?.status === 'NEW',
  );

  protected readonly manageLink = computed(
    () => `/w/${this.workspace.access()?.workspace.slug ?? ''}/help/replies`,
  );
  /** The student's other requests with this teacher, loaded when opened. */
  protected readonly showOthers = signal(false);
  protected readonly others = signal<HelpRequestSummary[] | null>(null);
  protected readonly escalating = signal(false);
  protected readonly escalateNote = signal('');
  private readonly me = computed(() => this.auth.user()?.id ?? '');
  protected readonly canAssign = computed(() => this.workspace.can('support.ticket.assign'));
  /** A free request, or, for a supervisor, one held by someone else. */
  protected readonly canTake = computed(() => {
    const holder = this.request()?.assignee?.id;
    return this.canReply() && holder !== this.me() && (!holder || this.canAssign());
  });
  /** An assistant hands over to the teacher, unless the teacher already holds it. */
  protected readonly canEscalate = computed(() => {
    const r = this.request();
    if (!r || !this.canReply() || this.workspace.access()?.workspace.isOwner) return false;
    const owner = this.members().find((m) => m.isOwner)?.id;
    return !(r.escalated && r.assignee?.id === owner);
  });

  protected readonly shown = computed<ChatMessage[]>(() => {
    const thread = this.request()?.thread ?? [];
    const pending = this.pending();
    return pending ? [...thread, pending] : thread;
  });
  protected readonly slug = computed(() => this.workspace.access()?.workspace.slug ?? '');
  protected readonly canSeeStudent = computed(() => this.workspace.can('students.view'));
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
      untracked(() => {
        this.request.set(null);
        this.showOthers.set(false);
        this.others.set(null);
        this.drafting.set(false);
        this.drafted.set(null);
        this.draftError.set(null);
        void this.load();
      });
    });

    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      const timer = setInterval(() => void this.poll(), POLL_MS);
      const onShow = (): void => {
        if (document.visibilityState === 'visible') void this.poll();
      };
      document.addEventListener('visibilitychange', onShow);
      inject(DestroyRef).onDestroy(() => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onShow);
        this.dropPending();
      });
    }
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.missing.set(false);
    try {
      this.request.set(await this.api().detail(this.id()));
      this.scrollDown();
      if (this.side() === 'team' && !this.members().length) {
        void this.desk
          .members()
          .then((m) => this.members.set(m))
          .catch(() => undefined);
        if (this.canReply()) {
          void this.saved
            .list()
            .then((r) => this.savedReplies.set(r))
            .catch(() => undefined);
          void this.replyDrafts
            .state()
            .then((s) => this.drafts.set(s))
            .catch(() => undefined);
        }
      }
    } catch (err) {
      const e = toApiError(err);
      if (e.status === 404) this.missing.set(true);
      else this.loadError.set(e.messageKey);
    }
  }

  protected async draft(): Promise<void> {
    const id = this.id();
    this.drafting.set(true);
    this.draftError.set(null);
    try {
      const draft = await this.replyDrafts.write(id);
      // Another request was opened, or somebody answered meanwhile.
      if (this.id() !== id || this.request()?.status !== 'NEW') return;
      this.mode.set('reply');
      this.drafted.set(draft);
      this.composer()?.put(draft.body);
    } catch (err) {
      if (this.id() !== id) return;
      const e = toApiError(err);
      this.draftError.set(e.messageKey);
      if (e.status === 409) void this.refresh();
    } finally {
      if (this.id() === id) this.drafting.set(false);
    }
  }

  protected async reply(message: ComposedMessage): Promise<void> {
    const id = this.id();
    const team = this.side() === 'team';
    const note = team && this.mode() === 'note';
    const draft = this.drafted();
    this.busy.set(true);
    this.error.set(null);
    this.pending.set({
      id: 'pending',
      fromTeam: this.side() === 'team',
      author: this.auth.user()?.fullName ?? '',
      body: message.body,
      hasPicture: !note && !!message.picture,
      internal: note,
      localPicture: !note && message.picture ? URL.createObjectURL(message.picture) : undefined,
      at: new Date().toISOString(),
      pending: true,
    });
    this.composer()?.reset();
    this.drafted.set(null);
    this.draftError.set(null);
    this.scrollDown();
    try {
      const next = note
        ? await this.desk.note(id, message.body)
        : team
          ? await this.desk.answer(id, message.body, message.picture, !!draft)
          : await this.mine.reply(id, message.body, message.picture);
      if (this.id() === id) this.request.set(next);
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
      this.composer()?.restore(message);
      this.drafted.set(draft);
    } finally {
      this.dropPending();
      this.busy.set(false);
    }
  }

  protected toggleOthers(): void {
    this.showOthers.set(!this.showOthers());
    if (this.showOthers() && !this.others()) {
      void this.desk
        .others(this.id())
        .then((list) => this.others.set(list))
        .catch(() => this.others.set([]));
    }
  }

  protected close(): Promise<void> {
    return this.act(() => this.api().close(this.id()));
  }

  protected claim(): Promise<void> {
    return this.act(() => this.desk.claim(this.id()));
  }

  protected assign(userId: string): Promise<void> {
    return this.act(() => this.desk.assign(this.id(), userId || null));
  }

  protected async escalate(): Promise<void> {
    await this.act(() => this.desk.escalate(this.id(), this.escalateNote().trim()));
    if (!this.error()) {
      this.escalating.set(false);
      this.escalateNote.set('');
    }
  }

  /** A step on the request; the new state comes back whole. */
  private async act(fn: () => Promise<HelpRequestDetail>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.request.set(await fn());
      this.scrollDown();
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
      // Someone else moved it meanwhile: show where it stands now.
      if (toApiError(err).status === 409) void this.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  private async refresh(): Promise<void> {
    try {
      this.request.set(await this.api().detail(this.id()));
    } catch {
      // The next round of updates tries again.
    }
  }

  protected scrolled(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    if (this.stick) this.newBelow.set(false);
  }

  /** A picture loaded and pushed the end down: follow it if the reader was there. */
  protected keepDown(): void {
    if (this.stick) this.scrollDown();
  }

  protected scrollDown(): void {
    this.stick = true;
    this.newBelow.set(false);
    afterNextRender(
      () => {
        const el = this.scroller()?.nativeElement;
        if (el) el.scrollTop = el.scrollHeight;
      },
      { injector: this.injector },
    );
  }

  /** Asks what changed, unless a message is on its way or nobody is looking. */
  private async poll(): Promise<void> {
    const current = this.request();
    if (!current || current.status === 'CLOSED' || this.busy() || document.hidden) return;
    let updates: HelpUpdates;
    try {
      updates = await this.api().updates(current.id, current.thread.length, current.events.length);
    } catch {
      return; // The next round asks again.
    }
    const now = this.request();
    if (!now || now.id !== current.id || this.busy()) return;
    const known = new Set(now.thread.map((m) => m.id));
    const added = updates.thread.filter((m) => !known.has(m.id));
    const seen = new Set(now.events.map((e) => e.id));
    const lines = updates.events.filter((e) => !seen.has(e.id));
    const same =
      !added.length &&
      !lines.length &&
      updates.status === now.status &&
      updates.escalated === now.escalated &&
      (updates.assignee?.id ?? null) === (now.assignee?.id ?? null);
    if (same) return;
    this.request.set({
      ...now,
      status: updates.status,
      closedAt: updates.closedAt,
      closedByTimer: updates.closedByTimer,
      messages: updates.messages,
      assignee: updates.assignee,
      escalated: updates.escalated,
      thread: [...now.thread, ...added],
      events: [...now.events, ...lines],
    });
    if (this.side() === 'team' && updates.status !== now.status) void this.desk.refreshWaiting();
    if (this.stick) this.scrollDown();
    else if (added.length || lines.length) this.newBelow.set(true);
  }

  private dropPending(): void {
    const src = this.pending()?.localPicture;
    if (src) URL.revokeObjectURL(src);
    this.pending.set(null);
  }

  private api(): MyHelpApi | HelpDeskApi {
    return this.side() === 'team' ? this.desk : this.mine;
  }
}
