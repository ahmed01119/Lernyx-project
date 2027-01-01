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
import { RouterLink } from '@angular/router';
import {
  CONTACT_METHODS,
  CONTACT_OUTCOMES,
  type ContactMethod,
  type ContactOutcome,
  FOLLOWUP_LIMITS,
  type FollowupAlert,
  type FollowupDetail,
  type FollowupStudent,
  whatsappLink,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { cairoLocalToIso } from '../../core/i18n/cairo-time';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { ExtraAttemptForm } from '../students/extra-attempt-form';
import { AlertWords } from './alert-words';
import { FollowupApi } from './followup.api';

/**
 * One student in the follow-up list (M4.4a): their alerts, last watch, who follows them and the
 * next call; opened, the calls written and the alerts closed, with taking, writing a call and
 * closing alerts for members who follow students up. A missed or failed exam can be given an
 * extra attempt from its alert (M4.4b); the name opens the student's page.
 */
@Component({
  selector: 'app-followup-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, Button, Icon, Segmented, ExtraAttemptForm],
  host: { class: 'block' },
  template: `
    @let s = shown();
    <article class="flex flex-col gap-3 rounded-row p-3" [class.bg-row]="open()">
      <div class="flex items-start gap-3">
        <span
          aria-hidden="true"
          class="flex size-9 flex-none items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
          >{{ s.student.name.charAt(0) }}</span
        >
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            @if (linkName() && canSeeStudent()) {
              <a
                [routerLink]="studentLink()"
                class="text-caption font-semibold text-fg underline-offset-2 hover:underline"
                ><bdi>{{ s.student.name }}</bdi></a
              >
            } @else {
              <bdi class="text-caption font-semibold">{{ s.student.name }}</bdi>
            }
            @if (due()) {
              <span
                class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-semibold text-accent-text"
                >{{ 'followup.due' | transloco }}</span
              >
            } @else if (s.nextAt) {
              <span class="flex items-center gap-1 text-tag text-muted"
                ><app-icon name="calendar" [size]="12" />{{
                  'followup.nextAt' | transloco: { at: when(s.nextAt) }
                }}</span
              >
            }
          </div>
          @if (s.alerts.length) {
            <ul class="m-0 flex list-none flex-wrap gap-1.5 p-0">
              @for (a of s.alerts; track a.id) {
                <li
                  class="rounded-full bg-card px-2.5 py-0.5 text-tag ring-1 ring-line"
                  [title]="a.course?.title ?? ''"
                >
                  <span class="font-semibold">{{ 'followup.rule.' + a.rule | transloco }}</span>
                  · {{ words.of(a) }}
                </li>
              }
            </ul>
          }
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-tag text-muted">
            <span class="flex items-center gap-1"
              ><app-icon name="play" [size]="12" />{{
                s.lastWatchedAt
                  ? ('followup.lastWatched' | transloco: { ago: ago(s.lastWatchedAt) })
                  : ('followup.neverWatched' | transloco)
              }}</span
            >
            <span class="flex items-center gap-1"
              ><app-icon name="user" [size]="12" />
              @if (s.holder; as who) {
                {{ 'followup.with' | transloco }} <bdi>{{ who.name }}</bdi>
              } @else {
                {{ 'followup.free' | transloco }}
              }
            </span>
            @if (s.lastContact; as c) {
              <span class="flex items-center gap-1"
                ><app-icon name="phone" [size]="12" />{{
                  'followup.method.' + c.method | transloco
                }}
                · {{ 'followup.outcome.' + c.outcome | transloco }} · {{ ago(c.at) }}</span
              >
            }
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 ps-12">
        @if (whatsapp(); as link) {
          <a
            appButton
            variant="outline"
            size="sm"
            [href]="link"
            target="_blank"
            rel="noopener noreferrer"
            ><app-icon name="chat" [size]="15" class="me-1.5" />{{
              'followup.whatsapp' | transloco
            }}</a
          >
          <button appButton type="button" variant="ghost" size="sm" (click)="copy()">
            <app-icon [name]="copied() ? 'check' : 'copy'" [size]="15" class="me-1.5" />
            <bdi class="num" dir="ltr">{{ s.student.phone }}</bdi>
          </button>
        } @else {
          <span class="text-tag text-muted">
            {{ 'followup.noPhone' | transloco }}
            @if (s.student.email) {
              · <bdi dir="ltr">{{ s.student.email }}</bdi>
            }
          </span>
        }
        <button
          appButton
          type="button"
          variant="ghost"
          size="sm"
          class="ms-auto"
          [attr.aria-expanded]="open()"
          (click)="toggle()"
        >
          {{ (open() ? 'followup.less' : 'followup.more') | transloco }}
          <app-icon [name]="open() ? 'chevron-up' : 'chevron-down'" [size]="15" class="ms-1" />
        </button>
      </div>

      @if (open()) {
        <div class="flex flex-col gap-4 ps-12">
          @if (error(); as e) {
            <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
          }

          @if (canManage()) {
            <div class="flex flex-wrap gap-2">
              @if (s.holder?.id !== me()) {
                @if (!s.holder || isOwner()) {
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    [loading]="busy() === 'take'"
                    (click)="take()"
                  >
                    {{ 'followup.take' | transloco }}
                  </button>
                }
              }
              @if (s.holder && (s.holder.id === me() || isOwner())) {
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [loading]="busy() === 'release'"
                  (click)="release()"
                >
                  {{ 'followup.release' | transloco }}
                </button>
              }
            </div>

            <!-- Open alerts, each closed on its own -->
            @if (s.alerts.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (a of s.alerts; track a.id) {
                  <li class="flex flex-col gap-2 rounded-row bg-card p-2.5 ring-1 ring-line">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="w-full min-w-0 text-caption sm:w-auto sm:flex-1">
                        <span class="font-semibold">{{
                          'followup.rule.' + a.rule | transloco
                        }}</span>
                        · {{ words.of(a) }}
                        @if (a.course) {
                          <span class="text-muted">
                            · <bdi>{{ a.course.title }}</bdi></span
                          >
                        }
                      </span>
                      @if (canGrant() && grantable(a) && granting() !== a.id) {
                        <button
                          appButton
                          type="button"
                          variant="outline"
                          size="sm"
                          (click)="granting.set(a.id)"
                        >
                          {{ 'extraAttempt.button' | transloco }}
                        </button>
                      }
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [loading]="busy() === 'close:' + a.id"
                        (click)="close([a.id], 'RESOLVED')"
                      >
                        <app-icon name="check" [size]="15" class="me-1" />{{
                          'followup.close.resolved' | transloco
                        }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="dismissing.set(dismissing() === a.id ? null : a.id)"
                      >
                        {{ 'followup.close.dismiss' | transloco }}
                      </button>
                    </div>
                    @if (granting() === a.id && a.itemId) {
                      <app-extra-attempt-form
                        [studentId]="s.student.id"
                        [examId]="a.itemId"
                        [examTitle]="a.details.title ?? ''"
                        (granted)="granting.set(null)"
                        (cancelled)="granting.set(null)"
                      />
                    }
                    @if (dismissing() === a.id) {
                      <div class="flex flex-wrap items-center gap-2">
                        <input
                          class="lx-input h-9 min-w-48 flex-1"
                          [maxLength]="limits.reason"
                          [placeholder]="'followup.close.reasonPlaceholder' | transloco"
                          [attr.aria-label]="'followup.close.reason' | transloco"
                          [value]="reason()"
                          (input)="reason.set($any($event.target).value)"
                        />
                        <button
                          appButton
                          type="button"
                          size="sm"
                          [disabled]="!reason().trim()"
                          [loading]="busy() === 'close:' + a.id"
                          (click)="close([a.id], 'DISMISSED')"
                        >
                          {{ 'followup.close.confirm' | transloco }}
                        </button>
                      </div>
                    }
                  </li>
                }
              </ul>
            }

            <!-- Writing down a call -->
            <form
              class="flex flex-col gap-3 rounded-row bg-card p-3 ring-1 ring-line"
              (submit)="$event.preventDefault(); log()"
            >
              <h3 class="m-0 text-caption font-semibold">{{ 'followup.log.title' | transloco }}</h3>
              <app-segmented
                [options]="methods()"
                [value]="method()"
                [label]="'followup.log.method' | transloco"
                (valueChange)="method.set($event)"
              />
              <app-segmented
                [options]="outcomes()"
                [value]="outcome()"
                [label]="'followup.log.outcome' | transloco"
                (valueChange)="outcome.set($event)"
              />
              <textarea
                class="lx-input min-h-20 py-2"
                rows="2"
                [maxLength]="limits.note"
                [placeholder]="'followup.log.notePlaceholder' | transloco"
                [attr.aria-label]="'followup.log.note' | transloco"
                [value]="note()"
                (input)="note.set($any($event.target).value)"
              ></textarea>
              <label class="flex flex-col gap-1 text-caption">
                <span class="text-muted">{{ 'followup.log.next' | transloco }}</span>
                <input
                  type="datetime-local"
                  class="lx-input num max-w-64"
                  dir="ltr"
                  [value]="next()"
                  (input)="next.set($any($event.target).value)"
                />
              </label>
              <div>
                <button appButton type="submit" size="sm" [loading]="busy() === 'log'">
                  {{ 'followup.log.save' | transloco }}
                </button>
              </div>
            </form>
          }

          <!-- History -->
          @if (detail(); as d) {
            <section class="flex flex-col gap-2">
              <h3 class="m-0 text-caption font-semibold">
                {{ 'followup.history.contacts' | transloco }}
              </h3>
              @if (!d.contacts.length) {
                <p class="m-0 text-tag text-muted">{{ 'followup.history.none' | transloco }}</p>
              } @else {
                <ol class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (c of d.contacts; track c.id) {
                    <li class="flex flex-col gap-0.5 border-s-2 border-line ps-3">
                      <span class="text-caption">
                        <span class="font-semibold">{{
                          'followup.method.' + c.method | transloco
                        }}</span>
                        · {{ 'followup.outcome.' + c.outcome | transloco }}
                      </span>
                      @if (c.note) {
                        <span class="whitespace-pre-line text-caption"
                          ><bdi>{{ c.note }}</bdi></span
                        >
                      }
                      <span class="text-tag text-muted"
                        ><bdi>{{ c.by.name }}</bdi> · {{ when(c.at) }}
                        @if (c.nextAt) {
                          · {{ 'followup.nextAt' | transloco: { at: when(c.nextAt) } }}
                        }
                      </span>
                    </li>
                  }
                </ol>
              }
              @if (d.closed.length) {
                <h3 class="m-0 mt-2 text-caption font-semibold">
                  {{ 'followup.history.closed' | transloco }}
                </h3>
                <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                  @for (a of d.closed; track a.id) {
                    <li class="text-tag text-muted">
                      <span class="font-semibold text-fg">{{
                        'followup.rule.' + a.rule | transloco
                      }}</span>
                      · {{ words.of(a) }} ·
                      @if (a.closedBy; as by) {
                        {{ 'followup.history.' + a.status | transloco: { name: by.name } }}
                      } @else {
                        {{ 'followup.history.auto' | transloco }}
                      }
                      @if (a.closedAt) {
                        · {{ when(a.closedAt) }}
                      }
                      @if (a.reason) {
                        · <bdi>{{ a.reason }}</bdi>
                      }
                    </li>
                  }
                </ul>
              }
            </section>
          } @else if (!error()) {
            <p class="m-0 text-tag text-muted">{{ 'common.loading' | transloco }}</p>
          }
        </div>
      }
    </article>
  `,
})
export class FollowupCard implements OnInit {
  private readonly api = inject(FollowupApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly words = inject(AlertWords);

  readonly student = input.required<FollowupStudent>();
  readonly canManage = input(false);
  readonly isOwner = input(false);
  readonly me = input('');
  /** Opened at once, as on the student's page; a detail given as the student is used as is. */
  readonly startOpen = input(false);
  /** The name links to the student's page. */
  readonly linkName = input(true);
  /** After a change, so the list can move or drop the student. */
  readonly changed = output<FollowupDetail>();

  protected readonly limits = FOLLOWUP_LIMITS;
  protected readonly open = signal(false);
  protected readonly detail = signal<FollowupDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly dismissing = signal<string | null>(null);
  protected readonly reason = signal('');
  protected readonly method = signal<ContactMethod>('CALL');
  protected readonly outcome = signal<ContactOutcome>('REACHED');
  protected readonly note = signal('');
  protected readonly next = signal('');
  protected readonly granting = signal<string | null>(null);
  protected readonly canGrant = computed(() => this.workspace.can('assessment.attempt.grant'));
  protected readonly canSeeStudent = computed(() => this.workspace.can('students.view'));
  protected readonly studentLink = computed(
    () =>
      `/w/${this.workspace.access()?.workspace.slug ?? ''}/students/${this.student().student.id}`,
  );

  /** The latest copy: the opened detail once loaded, else the list's row. */
  protected readonly shown = computed<FollowupStudent>(() => this.detail() ?? this.student());
  protected readonly due = computed(() => {
    const at = this.shown().nextAt;
    return !!at && Date.parse(at) <= Date.now();
  });
  protected readonly whatsapp = computed(() => whatsappLink(this.shown().student.phone));
  protected readonly methods = computed(() => {
    const lang = this.language.lang();
    return CONTACT_METHODS.map((value) => ({
      value,
      label: this.transloco.translate(`followup.method.${value}`, {}, lang),
    }));
  });
  protected readonly outcomes = computed(() => {
    const lang = this.language.lang();
    return CONTACT_OUTCOMES.map((value) => ({
      value,
      label: this.transloco.translate(`followup.outcome.${value}`, {}, lang),
    }));
  });

  ngOnInit(): void {
    if (!this.startOpen()) return;
    this.open.set(true);
    const s = this.student();
    if ('contacts' in s) this.detail.set(s as FollowupDetail);
    else void this.load();
  }

  /** A missed exam, or a low mark in an exam (not an assignment). */
  protected grantable(a: FollowupAlert): boolean {
    return !!a.itemId && (a.rule === 'MISSED_EXAM' || (a.rule === 'LOW_SCORE' && !!a.details.exam));
  }

  protected toggle(): void {
    this.open.update((o) => !o);
    if (this.open() && !this.detail()) void this.load();
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      this.detail.set(await this.api.detail(this.student().student.id));
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    }
  }

  protected take(): Promise<void> {
    return this.act('take', () => this.api.take(this.id()));
  }

  protected release(): Promise<void> {
    return this.act('release', () => this.api.release(this.id()));
  }

  protected close(ids: FollowupAlert['id'][], as: 'RESOLVED' | 'DISMISSED'): Promise<void> {
    const reason = as === 'DISMISSED' ? this.reason().trim() : null;
    return this.act(`close:${ids[0]}`, async () => {
      const d = await this.api.close(this.id(), { alertIds: ids, as, reason });
      this.dismissing.set(null);
      this.reason.set('');
      return d;
    });
  }

  protected log(): Promise<void> {
    const nextAt = this.next() ? cairoLocalToIso(this.next()) : null;
    return this.act('log', async () => {
      const d = await this.api.contact(this.id(), {
        method: this.method(),
        outcome: this.outcome(),
        note: this.note().trim() || null,
        nextAt,
      });
      this.note.set('');
      this.next.set('');
      return d;
    });
  }

  protected async copy(): Promise<void> {
    const phone = this.shown().student.phone;
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Copying can be refused (no permission); the number stays on screen to read.
    }
  }

  protected ago(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }

  protected when(at: string): string {
    return this.language.formatDate(at, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Cairo',
    });
  }

  private id(): string {
    return this.student().student.id;
  }

  private async act(name: string, run: () => Promise<FollowupDetail>): Promise<void> {
    this.busy.set(name);
    this.error.set(null);
    try {
      const d = await run();
      this.detail.set(d);
      this.changed.emit(d);
    } catch (err) {
      const e = toApiError(err);
      this.error.set(e.fieldCode('nextAt') ? 'followup.log.nextError' : e.messageKey);
      // Someone else changed the student meanwhile: show the latest.
      if (e.status === 409) void this.load();
    } finally {
      this.busy.set(null);
    }
  }
}
