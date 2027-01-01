import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type {
  InvitationSummary,
  MemberSummary,
  Permission,
  PermissionCatalog,
  RoleSummary,
  StaffSeats,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AccessForm, type AccessFormValue } from './access-form';
import { roleLabel } from './permission-labels';
import { RoleNamePipe } from './permission-picker';
import { TeamActivity } from './team-activity';
import { type AccessInput, TeamApi } from './team.api';
import { TeamRoles } from './team-roles';

type Tab = 'members' | 'invitations' | 'roles' | 'activity';

const STATUS_CLASS: Record<InvitationSummary['status'], string> = {
  PENDING: 'bg-ink text-on-ink',
  ACCEPTED: 'bg-positive-soft text-positive',
  DECLINED: 'bg-accent-soft text-accent-text',
  REVOKED: 'bg-row text-muted',
  EXPIRED: 'bg-row text-muted',
};

/**
 * The team (M4.1), /w/:slug/team: members and what each may do, invitations by email, roles, and
 * the supervisor's view of the assistants' work (D66, D67). The API checks every change again.
 */
@Component({
  selector: 'app-team-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    AccessForm,
    RoleNamePipe,
    TeamRoles,
    TeamActivity,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'team.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'team.subtitle' | transloco }}</p>
        </div>
        @if (can('members.invite') && !inviting() && catalog()) {
          <button appButton type="button" variant="accent" (click)="startInvite()">
            <app-icon name="plus" [size]="18" />{{ 'team.invite.button' | transloco }}
          </button>
        }
      </div>

      @if (seats(); as s) {
        <section
          class="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card bg-card p-5 shadow-card"
        >
          <div class="flex min-w-48 flex-1 flex-col gap-2">
            <span class="num text-body font-medium">{{
              'team.seats.line' | transloco: { used: s.used, limit: s.limit }
            }}</span>
            <div class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
              <div
                class="h-full rounded-full bg-ink transition-[width] duration-500"
                [style.width.%]="s.limit ? ((s.used + s.pending) / s.limit) * 100 : 100"
              ></div>
            </div>
          </div>
          @if (s.pending) {
            <span class="num text-caption text-muted">{{
              s.pending | lxCount: 'team.seats.pending'
            }}</span>
          }
          @if (s.used + s.pending >= s.limit) {
            <span class="text-caption text-accent-text">{{ 'team.seats.full' | transloco }}</span>
          }
        </section>
      }

      @if (inviting() && catalog(); as c) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-col gap-0.5">
            <h2 class="m-0 text-heading font-semibold">{{ 'team.invite.title' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">{{ 'team.invite.hint' | transloco }}</p>
          </div>
          <app-access-form
            [roles]="roles()"
            [groups]="c.groups"
            [held]="held()"
            [withEmail]="true"
            [submitLabel]="'team.invite.send' | transloco"
            [busy]="busy()"
            [error]="formError()"
            (submitted)="invite($event)"
            (cancelled)="inviting.set(false)"
          />
        </section>
      }

      @if (notice(); as n) {
        <app-alert tone="success">{{ n }}</app-alert>
      }

      <app-segmented
        class="w-full max-w-xl self-start"
        [label]="'team.title' | transloco"
        [options]="tabs()"
        [(value)]="tab"
      />

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (!loaded()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else {
        @switch (tab()) {
          @case ('members') {
            <ul class="m-0 flex list-none flex-col gap-3 p-0">
              @for (m of members(); track m.id) {
                <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span
                      class="flex size-10 shrink-0 items-center justify-center rounded-full bg-row text-body font-semibold"
                      aria-hidden="true"
                      >{{ initial(m.fullName) }}</span
                    >
                    <div class="flex min-w-0 flex-1 flex-col">
                      <span class="flex flex-wrap items-center gap-2 text-body font-semibold">
                        <bdi>{{ m.fullName }}</bdi>
                        @if (m.isOwner) {
                          <span class="rounded-full bg-ink px-2.5 py-0.5 text-tag text-on-ink">{{
                            'team.members.owner' | transloco
                          }}</span>
                        } @else if (m.isTeacher) {
                          <!-- A center's teacher (M5.2): managed on the teachers page. -->
                          <span
                            class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag text-accent-text"
                            >{{ 'team.members.teacher' | transloco }}</span
                          >
                        } @else if (m.id === me()) {
                          <span class="rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">{{
                            'team.members.you' | transloco
                          }}</span>
                        }
                      </span>
                      @if (m.email) {
                        <span class="truncate text-caption text-muted" dir="ltr">{{
                          m.email
                        }}</span>
                      }
                    </div>
                    <span class="num text-caption text-muted">
                      @if (m.lastActiveAt) {
                        {{ 'team.members.lastActive' | transloco }} {{ m.lastActiveAt | lxDate }}
                      } @else {
                        {{ 'team.members.neverActive' | transloco }}
                      }
                    </span>
                  </div>

                  @if (!m.isOwner) {
                    <div class="flex flex-wrap items-center gap-1.5">
                      @for (r of m.roles; track r.id) {
                        <span class="rounded-full bg-row px-2.5 py-1 text-tag">{{
                          r | lxRole
                        }}</span>
                      }
                      @if (m.extraPermissions.length) {
                        <span class="num rounded-full bg-row px-2.5 py-1 text-tag text-muted">{{
                          m.extraPermissions.length | lxCount: 'team.members.extra'
                        }}</span>
                      }
                      @if (!m.roles.length && !m.extraPermissions.length) {
                        <span class="text-tag text-muted">{{
                          'team.members.noAccess' | transloco
                        }}</span>
                      }
                      <span class="num ms-auto text-tag text-muted">{{
                        'team.members.joined' | transloco: { date: (m.joinedAt | lxDate) }
                      }}</span>
                    </div>

                    @if (editing() === m.id && catalog(); as c) {
                      <div class="border-t border-line pt-4">
                        <app-access-form
                          [roles]="roles()"
                          [groups]="c.groups"
                          [held]="held()"
                          [initial]="editInitial()"
                          [submitLabel]="'common.save' | transloco"
                          [busy]="busy()"
                          [error]="formError()"
                          (submitted)="saveAccess(m, $event)"
                          (cancelled)="editing.set(null)"
                        />
                      </div>
                    } @else if (manageable(m)) {
                      <div class="flex flex-wrap items-center gap-2">
                        @if (can('members.edit')) {
                          <button
                            appButton
                            type="button"
                            variant="outline"
                            size="sm"
                            (click)="startEdit(m)"
                          >
                            <app-icon name="pencil" [size]="15" />{{
                              'team.members.edit' | transloco
                            }}
                          </button>
                        }
                        @if (can('members.remove')) {
                          @if (removing() === m.id) {
                            <span
                              class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft py-1.5 ps-3 pe-1.5"
                            >
                              <span class="text-caption text-accent-text">{{
                                'team.members.removeConfirm' | transloco
                              }}</span>
                              <button
                                appButton
                                type="button"
                                variant="accent"
                                size="sm"
                                [loading]="busy()"
                                (click)="remove(m)"
                              >
                                {{ 'team.members.remove' | transloco }}
                              </button>
                              <button
                                appButton
                                type="button"
                                variant="ghost"
                                size="sm"
                                (click)="removing.set(null)"
                              >
                                {{ 'common.cancel' | transloco }}
                              </button>
                            </span>
                          } @else {
                            <button
                              appButton
                              type="button"
                              variant="ghost"
                              size="sm"
                              (click)="removing.set(m.id)"
                            >
                              <app-icon name="trash" [size]="15" />{{
                                'team.members.remove' | transloco
                              }}
                            </button>
                          }
                        }
                      </div>
                    }
                    @if (rowError()?.id === m.id) {
                      <app-alert>{{ rowError()!.key | transloco }}</app-alert>
                    }
                  }
                </li>
              }
            </ul>
            @if (members().length === 1) {
              <section class="rounded-card bg-card shadow-card">
                <app-empty-state
                  icon="users"
                  [title]="'team.members.aloneTitle' | transloco"
                  [body]="'team.members.aloneBody' | transloco"
                />
              </section>
            }
          }

          @case ('invitations') {
            @if (invitations().length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (i of invitations(); track i.id) {
                  <li
                    class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-card px-5 py-4 shadow-card"
                  >
                    <div class="flex min-w-0 flex-1 flex-col gap-1">
                      <span class="truncate text-body font-medium" dir="ltr">{{ i.email }}</span>
                      <span class="num text-tag text-muted">
                        {{ 'team.invitations.sent' | transloco: { date: (i.createdAt | lxDate) } }}
                        @if (i.status === 'PENDING') {
                          ·
                          {{
                            'team.invitations.until' | transloco: { date: (i.expiresAt | lxDate) }
                          }}
                        }
                        @if (accessOf(i); as a) {
                          · {{ a }}
                        }
                      </span>
                    </div>
                    <span
                      class="rounded-full px-2.5 py-0.5 text-tag font-medium"
                      [class]="statusClass[i.status]"
                      >{{ 'team.invitations.status.' + i.status | transloco }}</span
                    >
                    @if (can('members.invite') && i.status !== 'ACCEPTED' && sendable(i)) {
                      <span class="flex items-center gap-1">
                        <button
                          appButton
                          type="button"
                          variant="outline"
                          size="sm"
                          [loading]="busyId() === i.id"
                          (click)="resend(i)"
                        >
                          {{ 'team.invitations.resend' | transloco }}
                        </button>
                        @if (i.status === 'PENDING') {
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            [loading]="busyId() === 'revoke:' + i.id"
                            (click)="revoke(i)"
                          >
                            {{ 'team.invitations.revoke' | transloco }}
                          </button>
                        }
                      </span>
                    }
                    @if (rowError()?.id === i.id) {
                      <app-alert class="w-full">{{ rowError()!.key | transloco }}</app-alert>
                    }
                  </li>
                }
              </ul>
            } @else {
              <section class="rounded-card bg-card shadow-card">
                <app-empty-state
                  icon="inbox"
                  [title]="'team.invitations.emptyTitle' | transloco"
                  [body]="'team.invitations.emptyBody' | transloco"
                />
              </section>
            }
          }

          @case ('roles') {
            @if (catalog(); as c) {
              <app-team-roles
                [roles]="roles()"
                [groups]="c.groups"
                [held]="held()"
                [canManage]="can('roles.manage')"
                (changed)="reloadRoles()"
              />
            }
          }

          @case ('activity') {
            <app-team-activity
              [members]="members()"
              [showOverview]="can('staff.performance.view')"
              [showFeed]="can('staff.activity.view')"
            />
          }
        }
      }
    </div>
  `,
})
export class TeamPage {
  private readonly api = inject(TeamApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly statusClass = STATUS_CLASS;
  protected readonly tab = signal<Tab>('members');
  protected readonly members = signal<MemberSummary[]>([]);
  protected readonly roles = signal<RoleSummary[]>([]);
  protected readonly invitations = signal<InvitationSummary[]>([]);
  protected readonly seats = signal<StaffSeats | null>(null);
  protected readonly catalog = signal<PermissionCatalog | null>(null);
  protected readonly loaded = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly inviting = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly editInitial = signal<AccessInput>({ roleIds: [], extraPermissions: [] });
  protected readonly removing = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly busyId = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly rowError = signal<{ id: string; key: string } | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly me = computed(() => this.workspace.access()?.memberId ?? null);
  protected readonly held = computed<ReadonlySet<string>>(
    () => new Set(this.workspace.access()?.permissions ?? []),
  );

  protected readonly tabs = computed<SegmentOption<Tab>[]>(() => {
    this.language.lang();
    const t = (key: string) => this.transloco.translate(key);
    const tabs: SegmentOption<Tab>[] = [
      { value: 'members', label: t('team.tabs.members') },
      { value: 'invitations', label: t('team.tabs.invitations') },
      { value: 'roles', label: t('team.tabs.roles') },
    ];
    if (this.can('staff.activity.view') || this.can('staff.performance.view')) {
      tabs.push({ value: 'activity', label: t('team.tabs.activity') });
    }
    return tabs;
  });

  constructor() {
    void this.load();
  }

  protected can(permission: Permission): boolean {
    return this.workspace.can(permission);
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      const [members, roles, invitations, seats, catalog] = await Promise.all([
        this.api.members(),
        this.api.roles(),
        this.api.invitations(),
        this.api.seats(),
        this.api.catalog(),
      ]);
      this.members.set(members);
      this.roles.set(roles);
      this.invitations.set(invitations);
      this.seats.set(seats);
      this.catalog.set(catalog);
      this.loaded.set(true);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected initial(name: string): string {
    return name.trim().charAt(0) || '؟';
  }

  protected idsOf(m: MemberSummary): string[] {
    return m.roles.map((r) => r.id);
  }

  /** Someone else, not the owner, whose whole access the acting member holds (D66). */
  protected manageable(m: MemberSummary): boolean {
    if (m.isOwner || m.id === this.me()) return false;
    const held = this.held();
    const ids = new Set(this.idsOf(m));
    const fromRoles = this.roles().flatMap((r) => (ids.has(r.id) ? r.permissions : []));
    return [...fromRoles, ...m.extraPermissions].every((p) => held.has(p));
  }

  /** Whether the acting member may send this invitation's access again. */
  protected sendable(i: InvitationSummary): boolean {
    const held = this.held();
    const ids = new Set(i.roleIds);
    const fromRoles = this.roles().flatMap((r) => (ids.has(r.id) ? r.permissions : []));
    return [...fromRoles, ...i.extraPermissions].every((p) => held.has(p));
  }

  /** The invitation's roles by name, or the count of its permissions. */
  protected accessOf(i: InvitationSummary): string {
    const names = this.roles()
      .filter((r) => i.roleIds.includes(r.id))
      .map((r) => this.roleName(r));
    return names.join(this.language.lang() === 'ar' ? '، ' : ', ');
  }

  protected startInvite(): void {
    this.formError.set(null);
    this.notice.set(null);
    this.editing.set(null);
    this.inviting.set(true);
  }

  protected startEdit(m: MemberSummary): void {
    this.formError.set(null);
    this.rowError.set(null);
    this.removing.set(null);
    // Set once: a new object on every check would reset the form's choices.
    this.editInitial.set({ roleIds: this.idsOf(m), extraPermissions: m.extraPermissions });
    this.editing.set(m.id);
  }

  protected async invite(value: AccessFormValue): Promise<void> {
    this.busy.set(true);
    this.formError.set(null);
    try {
      const sent = await this.api.invite(value);
      this.inviting.set(false);
      this.notice.set(this.transloco.translate('team.invite.sent', { email: sent.email }));
      this.tab.set('invitations');
      await this.refresh();
    } catch (e) {
      this.formError.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  protected async saveAccess(m: MemberSummary, value: AccessFormValue): Promise<void> {
    this.busy.set(true);
    this.formError.set(null);
    try {
      const updated = await this.api.updateMember(m.id, {
        roleIds: value.roleIds,
        extraPermissions: value.extraPermissions,
      });
      this.members.update((list) => list.map((x) => (x.id === m.id ? updated : x)));
      this.editing.set(null);
    } catch (e) {
      this.formError.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(m: MemberSummary): Promise<void> {
    this.busy.set(true);
    this.rowError.set(null);
    try {
      await this.api.removeMember(m.id);
      this.removing.set(null);
      await this.refresh();
    } catch (e) {
      this.rowError.set({ id: m.id, key: toApiError(e).messageKey });
    } finally {
      this.busy.set(false);
    }
  }

  protected async resend(i: InvitationSummary): Promise<void> {
    this.busyId.set(i.id);
    this.rowError.set(null);
    this.notice.set(null);
    try {
      // Roles deleted since are left out; a new invitation replaces any open one to the address.
      const roleIds = i.roleIds.filter((id) => this.roles().some((r) => r.id === id));
      await this.api.invite({ email: i.email, roleIds, extraPermissions: i.extraPermissions });
      this.notice.set(this.transloco.translate('team.invite.sent', { email: i.email }));
      await this.refresh();
    } catch (e) {
      this.rowError.set({ id: i.id, key: toApiError(e).messageKey });
    } finally {
      this.busyId.set(null);
    }
  }

  protected async revoke(i: InvitationSummary): Promise<void> {
    this.busyId.set(`revoke:${i.id}`);
    this.rowError.set(null);
    try {
      await this.api.revokeInvitation(i.id);
      await this.refresh();
    } catch (e) {
      this.rowError.set({ id: i.id, key: toApiError(e).messageKey });
    } finally {
      this.busyId.set(null);
    }
  }

  protected async reloadRoles(): Promise<void> {
    // Role changes reach members' chips and the access forms.
    await this.refresh();
  }

  /** Reloads the lists after a change, keeping the page as it is. */
  private async refresh(): Promise<void> {
    try {
      const [members, roles, invitations, seats] = await Promise.all([
        this.api.members(),
        this.api.roles(),
        this.api.invitations(),
        this.api.seats(),
      ]);
      this.members.set(members);
      this.roles.set(roles);
      this.invitations.set(invitations);
      this.seats.set(seats);
    } catch {
      // The lists stay as they were; the next action reloads them.
    }
  }

  private roleName(r: RoleSummary): string {
    const label = roleLabel(r);
    return label.key ? this.transloco.translate(label.key) : label.text;
  }
}
