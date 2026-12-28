import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CenterTeacher, CenterTeacherStatus, TeacherList } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { TeacherProfilePicker } from './teacher-profile-picker';
import { type TeacherProfile, TeachersApi } from './teachers.api';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A center's teachers (M5.2, D97): active, invited and suspended ones, against the plan's
 * teacher limit. Inviting asks for the email and what they teach here.
 */
@Component({
  selector: 'app-teachers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Autofocus,
    Button,
    FormField,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    TeacherProfilePicker,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'teachers.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'teachers.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (list(); as l) {
            <span
              class="num rounded-full px-3 py-1.5 text-caption"
              [class]="full() ? 'bg-accent-soft text-accent-text' : 'bg-row'"
              data-usage
              >{{
                'teachers.usage' | transloco: { used: l.usage.used, limit: l.usage.limit }
              }}</span
            >
          }
          @if (!inviting()) {
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [disabled]="full() || !list()"
              (click)="startInvite()"
            >
              <app-icon name="plus" [size]="16" />{{ 'teachers.invite' | transloco }}
            </button>
          }
        </div>
      </div>

      @if (full()) {
        <p class="m-0 rounded-row bg-row px-3.5 py-2.5 text-caption">
          {{ 'teachers.full' | transloco }}
        </p>
      }

      @if (inviting()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card" data-invite>
          <div class="flex flex-col gap-1">
            <h2 class="m-0 text-heading font-semibold">{{ 'teachers.new' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">{{ 'teachers.newHint' | transloco }}</p>
          </div>
          <app-field
            for="teacher-email"
            class="max-w-md"
            [label]="'teachers.form.email' | transloco"
            [error]="emailError()"
          >
            <input
              appAutofocus
              id="teacher-email"
              class="lx-input"
              type="email"
              dir="ltr"
              autocomplete="off"
              maxlength="254"
              [value]="email()"
              (input)="setEmail($any($event.target).value)"
              [attr.aria-invalid]="!!emailError()"
            />
          </app-field>
          <app-teacher-profile-picker [(value)]="profile" idPrefix="invite" />
          @if (error(); as key) {
            <app-alert>{{ key | transloco }}</app-alert>
          }
          <div class="flex flex-wrap gap-2">
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [loading]="busy() === 'invite'"
              (click)="invite()"
            >
              {{ 'teachers.send' | transloco }}
            </button>
            <button appButton type="button" variant="ghost" size="sm" (click)="inviting.set(false)">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </section>
      }

      @if (sent()) {
        <p
          class="m-0 rounded-row bg-positive-soft px-3.5 py-2.5 text-caption text-positive"
          role="status"
        >
          {{ 'teachers.sent' | transloco: { email: sent() } }}
        </p>
      }

      <app-segmented
        class="w-full self-start sm:w-[26rem]"
        [options]="views()"
        [label]="'teachers.title' | transloco"
        [(value)]="view"
      />

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (list() === null) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (shown().length) {
        <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
          @for (t of shown(); track t.memberId ?? t.invitationId) {
            <li
              class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
              [class.opacity-70]="t.status === 'SUSPENDED'"
              [attr.data-teacher]="t.email"
            >
              <div class="flex items-start gap-3">
                <span
                  class="flex size-10 flex-none items-center justify-center rounded-full font-semibold"
                  [class]="t.status === 'INVITED' ? 'bg-row text-muted' : 'bg-ink text-on-ink'"
                  aria-hidden="true"
                >
                  @if (t.fullName) {
                    {{ t.fullName.trim().charAt(0) }}
                  } @else {
                    <app-icon name="user" [size]="17" />
                  }
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <h2 class="m-0 truncate text-heading font-semibold">
                    <bdi>{{ t.fullName || t.email }}</bdi>
                  </h2>
                  @if (t.fullName && t.email) {
                    <bdi class="truncate text-caption text-muted" dir="ltr">{{ t.email }}</bdi>
                  }
                </div>
                <span
                  class="flex-none rounded-full px-2.5 py-1 text-tag font-medium"
                  [class]="tone[t.status]"
                  >{{ 'teachers.status.' + t.status | transloco }}</span
                >
              </div>

              <div class="flex flex-col gap-1.5">
                <span class="text-tag text-muted">{{ 'teachers.teaches' | transloco }}</span>
                @if (t.subjectIds.length) {
                  <div class="flex flex-wrap gap-1.5">
                    @for (id of t.subjectIds; track id) {
                      <span class="rounded-full bg-row px-2.5 py-1 text-tag">{{
                        taxonomy.subjectName(id)
                      }}</span>
                    }
                  </div>
                } @else {
                  <span class="text-caption text-muted">{{
                    'teachers.noSubjects' | transloco
                  }}</span>
                }
                @if (t.gradeLevelIds.length) {
                  <span class="text-caption text-muted">{{ grades(t) }}</span>
                }
              </div>

              <div class="mt-auto flex flex-wrap items-center justify-between gap-2">
                @if (t.status === 'INVITED') {
                  <span class="num text-caption text-muted">{{
                    'teachers.expires' | transloco: { date: (t.expiresAt | lxDate) }
                  }}</span>
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [loading]="busy() === t.invitationId"
                    (click)="revoke(t)"
                  >
                    {{ 'teachers.revoke' | transloco }}
                  </button>
                } @else {
                  <span class="num text-caption text-muted">{{
                    t.courseCount | lxCount: 'teachers.courseCount'
                  }}</span>
                  <a
                    [routerLink]="[t.memberId]"
                    class="flex items-center gap-1 text-caption font-medium text-fg no-underline hover:underline"
                    >{{ 'teachers.open' | transloco
                    }}<app-icon name="arrow-back" [size]="14" class="ltr:-scale-x-100"
                  /></a>
                }
              </div>
            </li>
          }
        </ul>
      } @else {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="users"
            [title]="'teachers.empty.' + view() | transloco"
            [body]="view() === 'ACTIVE' ? ('teachers.emptyBody' | transloco) : ''"
          />
        </section>
      }
    </div>
  `,
})
export class TeachersPage implements OnInit {
  private readonly api = inject(TeachersApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly taxonomy = inject(Taxonomy);

  protected readonly list = signal<TeacherList | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly view = signal<CenterTeacherStatus>('ACTIVE');
  protected readonly inviting = signal(false);
  protected readonly email = signal('');
  protected readonly profile = signal<TeacherProfile>({ subjectIds: [], gradeLevelIds: [] });
  protected readonly tried = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly serverEmailError = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly sent = signal<string | null>(null);

  protected readonly tone: Record<CenterTeacherStatus, string> = {
    ACTIVE: 'bg-positive-soft text-positive',
    INVITED: 'bg-accent-soft text-accent-text',
    SUSPENDED: 'bg-track text-muted',
  };

  protected readonly full = computed(() => {
    const u = this.list()?.usage;
    return !!u && u.used >= u.limit;
  });
  protected readonly shown = computed(() =>
    (this.list()?.teachers ?? []).filter((t) => t.status === this.view()),
  );
  protected readonly views = computed<SegmentOption<CenterTeacherStatus>[]>(() => {
    this.language.lang();
    const all = this.list()?.teachers ?? [];
    const label = (status: CenterTeacherStatus) => {
      const n = all.filter((t) => t.status === status).length;
      const name = this.transloco.translate(`teachers.view.${status}`);
      return n ? `${name} (${n})` : name;
    };
    return (['ACTIVE', 'INVITED', 'SUSPENDED'] as const).map((value) => ({
      value,
      label: label(value),
    }));
  });
  protected readonly emailError = computed(() => {
    if (this.serverEmailError()) return this.serverEmailError();
    if (!this.tried()) return null;
    const value = this.email().trim();
    if (!value) return 'REQUIRED';
    return EMAIL.test(value) ? null : 'INVALID';
  });

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.list.set(await this.api.list());
    } catch (e) {
      this.failed.set(toApiError(e).messageKey);
    }
  }

  protected grades(t: CenterTeacher): string {
    return t.gradeLevelIds
      .map((id) => this.taxonomy.gradeName(id))
      .filter(Boolean)
      .join(this.language.lang() === 'ar' ? '، ' : ', ');
  }

  protected startInvite(): void {
    this.inviting.set(true);
    this.sent.set(null);
    this.tried.set(false);
    this.error.set(null);
    this.serverEmailError.set(null);
    this.email.set('');
    this.profile.set({ subjectIds: [], gradeLevelIds: [] });
  }

  protected setEmail(value: string): void {
    this.email.set(value);
    this.serverEmailError.set(null);
  }

  protected async invite(): Promise<void> {
    this.tried.set(true);
    if (this.emailError() || this.busy()) return;
    this.busy.set('invite');
    this.error.set(null);
    try {
      const email = this.email().trim().toLowerCase();
      await this.api.invite({ email, ...this.profile() });
      this.inviting.set(false);
      this.sent.set(email);
      this.view.set('INVITED');
      await this.load();
    } catch (e) {
      const error = toApiError(e);
      const field = error.fieldCode('email');
      if (field) this.serverEmailError.set(field);
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async revoke(t: CenterTeacher): Promise<void> {
    if (!t.invitationId || this.busy()) return;
    this.busy.set(t.invitationId);
    try {
      await this.api.revoke(t.invitationId);
      await this.load();
    } catch (e) {
      this.failed.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
