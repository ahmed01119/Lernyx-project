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
import type { AdminAuditEntry } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi, type AuditFilter } from './admin.api';

/** Filter tabs: an action prefix each (the API filters by prefix). */
const AREAS = [
  'all',
  'workspace',
  'platform',
  'subscription',
  'plan',
  'taxonomy',
  'content',
  'review',
  'user',
  'auth',
  'admin',
] as const;
type Area = (typeof AREAS)[number];

/** Actions with a written label; any other shows its code. */
const KNOWN = new Set([
  'admin.mfa.verify',
  'assistant.case.open',
  'assistant.case.show',
  'assistant.case.handle',
  'auth.device.register',
  'auth.review_code.use',
  'auth.password.reset',
  'auth.session.reuse_detected',
  'content.course.create',
  'content.course.delete',
  'content.course.publish',
  'content.course.unpublish',
  'content.course.archive',
  'content.lesson.release',
  'platform.logo',
  'platform.color',
  'platform.request',
  'platform.approve',
  'platform.reject',
  'platform.suspend',
  'platform.resume',
  'workspace.public_page.update',
  'workspace.public_page.photo',
  'workspace.settings.video',
  'content.unit.delete',
  'content.lesson.delete',
  'content.book.create',
  'content.book.update',
  'content.book.file',
  'content.book.cover',
  'content.book.publish',
  'content.book.unpublish',
  'content.book.archive',
  'content.book.delete',
  'review.reply',
  'review.report',
  'review.hide',
  'review.keep',
  'commerce.price.set',
  'commerce.price.remove',
  'commerce.access.grant',
  'commerce.access.update',
  'commerce.access.revoke',
  'commerce.codes.generate',
  'commerce.codes.export',
  'commerce.codes.disable',
  'commerce.code.disable',
  'commerce.code.redeem',
  'commerce.transfer_account.create',
  'commerce.transfer_account.update',
  'commerce.payment.submit',
  'commerce.payment.cancel',
  'commerce.payment.approve',
  'commerce.payment.reject',
  'content.media.upload',
  'content.media.delete',
  'plan.create',
  'plan.update',
  'plan.version.create',
  'student.device.remove',
  'subscription.trial.start',
  'subscription.purchase',
  'subscription.upgrade',
  'taxonomy.systems.create',
  'taxonomy.systems.update',
  'taxonomy.stages.create',
  'taxonomy.stages.update',
  'taxonomy.grades.create',
  'taxonomy.grades.update',
  'taxonomy.subjects.create',
  'taxonomy.subjects.update',
  'taxonomy.grade_subjects.update',
  'taxonomy.academic_year.create',
  'taxonomy.academic_year.set_current',
  'user.device.remove',
  'user.register',
  'user.identifier.add',
  'user.close',
  'user.download',
  'user.restore',
  'user.erase',
  'workspace.application.submit',
  'workspace.application.resubmit',
  'workspace.approve',
  'workspace.reject',
  'workspace.suspend',
  'workspace.reactivate',
  'workspace.invitation.create',
  'workspace.invitation.decline',
  'workspace.invitation.revoke',
  'workspace.member.join',
  'workspace.member.remove',
  'workspace.member.update_access',
  'workspace.role.create',
  'workspace.role.update',
  'workspace.role.delete',
]);

const PAGE = 50;

/**
 * The platform audit log for the Super Admin (A6): every recorded action, newest first, by area,
 * by workspace (from a workspace page) or by the person who did it (from a row).
 */
@Component({
  selector: 'app-admin-audit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.audit.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.audit.subtitle' | transloco }}</p>
      </div>

      <nav
        class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1"
        [attr.aria-label]="'admin.audit.filter' | transloco"
      >
        @for (a of areas; track a) {
          <a
            [routerLink]="[]"
            [queryParams]="{ area: a === 'all' ? null : a }"
            queryParamsHandling="merge"
            [attr.aria-current]="a === current() ? 'page' : null"
            class="flex h-9 flex-none items-center rounded-full px-3.5 text-caption whitespace-nowrap no-underline transition-colors duration-150"
            [class]="
              a === current()
                ? 'bg-ink font-semibold text-on-ink'
                : 'text-muted hover:bg-row hover:text-fg'
            "
            >{{ 'admin.audit.area.' + a | transloco }}</a
          >
        }
      </nav>

      @if (workspace() || actor()) {
        <div class="flex flex-wrap items-center gap-2">
          @if (workspace()) {
            <a
              [routerLink]="[]"
              [queryParams]="{ workspace: null, workspaceName: null }"
              queryParamsHandling="merge"
              class="flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-caption text-fg no-underline hover:bg-track"
              [attr.aria-label]="'admin.audit.clear' | transloco"
            >
              {{ 'admin.audit.inWorkspace' | transloco }}:
              <bdi class="font-semibold">{{
                workspaceName() || ('admin.audit.workspace' | transloco)
              }}</bdi>
              <app-icon name="close" [size]="14" />
            </a>
          }
          @if (actor()) {
            <a
              [routerLink]="[]"
              [queryParams]="{ actor: null, actorName: null }"
              queryParamsHandling="merge"
              class="flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-caption text-fg no-underline hover:bg-track"
              [attr.aria-label]="'admin.audit.clear' | transloco"
            >
              {{ 'admin.audit.by' | transloco }}:
              <bdi class="font-semibold">{{ actorName() || '—' }}</bdi>
              <app-icon name="close" [size]="14" />
            </a>
          }
        </div>
      }

      <section class="rounded-card bg-card shadow-card">
        @if (failed()) {
          <app-error-state (retry)="reload()" />
        } @else if (items(); as list) {
          @if (list.length) {
            <ul class="m-0 flex list-none flex-col p-0">
              @for (e of list; track e.id) {
                <li
                  class="flex flex-col gap-1.5 border-b border-line px-5 py-3.5 last:border-b-0"
                  [attr.data-action]="e.action"
                >
                  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span class="text-body font-medium">
                      @if (known(e.action)) {
                        {{ 'admin.audit.actions.' + key(e.action) | transloco }}
                      } @else {
                        <code class="num" dir="ltr">{{ e.action }}</code>
                      }
                    </span>
                    <time class="num text-caption text-muted" [attr.datetime]="e.occurredAt">{{
                      e.occurredAt | lxDate: when
                    }}</time>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
                    @if (e.actorUserId) {
                      <a
                        [routerLink]="[]"
                        [queryParams]="{ actor: e.actorUserId, actorName: e.actorName }"
                        queryParamsHandling="merge"
                        class="text-fg no-underline hover:underline"
                        ><bdi>{{ e.actorName ?? '—' }}</bdi></a
                      >
                    } @else {
                      <span>{{ 'admin.audit.system' | transloco }}</span>
                    }
                    @if (e.actorType === 'PLATFORM_ADMIN') {
                      <span class="rounded-full bg-ink px-2 py-0.5 text-tag text-on-ink">{{
                        'admin.audit.adminTag' | transloco
                      }}</span>
                    }
                    @if (e.workspaceId) {
                      <a
                        [routerLink]="['/admin/workspaces', e.workspaceId]"
                        class="text-muted hover:text-fg"
                        >{{ 'admin.audit.openWorkspace' | transloco }}</a
                      >
                      @if (!workspace()) {
                        <a
                          [routerLink]="[]"
                          [queryParams]="{ workspace: e.workspaceId }"
                          queryParamsHandling="merge"
                          class="text-muted hover:text-fg"
                          >{{ 'admin.audit.onlyWorkspace' | transloco }}</a
                        >
                      }
                    }
                  </div>
                  @if (reason(e); as text) {
                    <p class="m-0 text-caption whitespace-pre-line">
                      <span class="text-muted">{{ 'admin.audit.reason' | transloco }}:</span>
                      <bdi>{{ text }}</bdi>
                    </p>
                  }
                  @if (e.before || e.after || e.ip) {
                    <details class="text-caption">
                      <summary class="w-fit cursor-pointer text-muted hover:text-fg">
                        {{ 'admin.audit.details' | transloco }}
                      </summary>
                      <div class="mt-2 flex flex-col gap-2" dir="ltr">
                        @if (e.before) {
                          <div>
                            <span class="text-muted">before</span>
                            <pre
                              class="num m-0 mt-1 overflow-x-auto rounded-row bg-row p-3 text-tag"
                              >{{ json(e.before) }}</pre>
                          </div>
                        }
                        @if (e.after) {
                          <div>
                            <span class="text-muted">after</span>
                            <pre
                              class="num m-0 mt-1 overflow-x-auto rounded-row bg-row p-3 text-tag"
                              >{{ json(e.after) }}</pre>
                          </div>
                        }
                        <span class="num text-muted"
                          >{{ e.entityType }}{{ e.entityId ? ' · ' + e.entityId : ''
                          }}{{ e.ip ? ' · IP ' + e.ip : '' }}</span
                        >
                      </div>
                    </details>
                  }
                </li>
              }
            </ul>
            @if (next()) {
              <div class="flex justify-center border-t border-line p-4">
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [loading]="loadingMore()"
                  (click)="more()"
                >
                  {{ 'admin.workspaces.more' | transloco }}
                </button>
              </div>
            }
          } @else {
            <app-empty-state icon="clock" [title]="'admin.audit.empty' | transloco" />
          }
        } @else {
          <div class="p-5"><app-skeleton-rows [rows]="8" /></div>
        }
      </section>
    </div>
  `,
})
export class AdminAuditPage {
  private readonly api = inject(AdminApi);

  /** From the address: `?area=`, `?workspace=` (+ its name), `?actor=` (+ their name). */
  readonly area = input<string>();
  readonly workspace = input<string>();
  readonly workspaceName = input<string>();
  readonly actor = input<string>();
  readonly actorName = input<string>();

  protected readonly areas = AREAS;
  protected readonly when: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  protected readonly items = signal<AdminAuditEntry[] | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly loadingMore = signal(false);

  protected readonly current = computed<Area>(() =>
    AREAS.includes(this.area() as Area) ? (this.area() as Area) : 'all',
  );
  private readonly filter = computed<AuditFilter>(() => ({
    ...(this.current() === 'all' ? {} : { action: `${this.current()}.` }),
    ...(this.workspace() ? { workspaceId: this.workspace() } : {}),
    ...(this.actor() ? { actorUserId: this.actor() } : {}),
  }));

  /** Answers to an older filter are dropped. */
  private request = 0;

  constructor() {
    effect(() => {
      const filter = this.filter();
      untracked(() => void this.load(filter));
    });
  }

  protected reload(): void {
    void this.load(this.filter());
  }

  protected known(action: string): boolean {
    return KNOWN.has(action);
  }

  protected key(action: string): string {
    return action.replaceAll('.', '_');
  }

  /** The reason the admin wrote when rejecting or suspending; the teacher read the same text. */
  protected reason(entry: AdminAuditEntry): string | null {
    const after = entry.after as { reason?: unknown } | null;
    return typeof after?.reason === 'string' && after.reason ? after.reason : null;
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }

  protected async more(): Promise<void> {
    const cursor = this.next();
    if (!cursor) return;
    this.loadingMore.set(true);
    const id = this.request;
    try {
      const page = await this.api.auditLogs({ ...this.filter(), cursor, limit: PAGE });
      if (id !== this.request) return;
      this.items.update((list) => [...(list ?? []), ...page.data]);
      this.next.set(page.nextCursor);
    } catch {
      // The button stays; the admin can try again.
    } finally {
      this.loadingMore.set(false);
    }
  }

  private async load(filter: AuditFilter): Promise<void> {
    const id = ++this.request;
    this.failed.set(false);
    this.items.set(null);
    try {
      const page = await this.api.auditLogs({ ...filter, limit: PAGE });
      if (id !== this.request) return;
      this.items.set(page.data);
      this.next.set(page.nextCursor);
    } catch {
      if (id === this.request) this.failed.set(true);
    }
  }
}
