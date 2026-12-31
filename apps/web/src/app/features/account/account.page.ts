import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CurrentUser, DeviceSummary, WorkspaceSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { API, toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { PlatformContext } from '../../core/platform/platform-context';
import { MyParentsSection } from '../family/my-parents';
import { OPERATOR } from '../../core/operator';
import { LegalSheet } from '../legal/legal-sheet';
import type { LegalDocument } from '../legal/legal.texts';
import { DeleteAccount } from './delete-account';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';

/**
 * The signed-in user's details, registered devices and workspaces (GET /me, /me/devices,
 * /me/workspaces). An account may own a teacher workspace and a center (M5.1): the list is the
 * way from one console to the other.
 */
@Component({
  selector: 'app-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LegalSheet,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    MyParentsSection,
    DeleteAccount,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <h1 class="m-0 text-title font-semibold">{{ 'account.title' | transloco }}</h1>

      <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'account.profile' | transloco }}</h2>
          @if (me.isLoading()) {
            <app-skeleton-rows [rows]="3" />
          } @else if (me.error()) {
            <app-error-state [messageKey]="meError()" (retry)="me.reload()" />
          } @else if (me.value()?.data; as u) {
            <dl class="m-0 flex flex-col gap-2">
              <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                <dt class="text-caption text-muted">{{ 'account.fullName' | transloco }}</dt>
                <dd class="m-0 min-w-0 truncate font-medium">
                  <bdi>{{ u.fullName }}</bdi>
                </dd>
              </div>
              <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                <dt class="text-caption text-muted">{{ 'account.phone' | transloco }}</dt>
                <dd class="m-0 flex items-center gap-2">
                  @if (u.phone) {
                    <bdi dir="ltr" class="num font-medium">{{ u.phone }}</bdi>
                    <span [class]="tag(u.phoneVerified)">{{
                      (u.phoneVerified ? 'account.verified' : 'account.notVerified') | transloco
                    }}</span>
                  } @else {
                    <span class="text-caption text-muted">{{ 'account.notSet' | transloco }}</span>
                  }
                </dd>
              </div>
              <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                <dt class="text-caption text-muted">{{ 'account.email' | transloco }}</dt>
                <dd class="m-0 flex min-w-0 items-center gap-2">
                  @if (u.email) {
                    <bdi dir="ltr" class="truncate font-medium">{{ u.email }}</bdi>
                    <span [class]="tag(u.emailVerified)">{{
                      (u.emailVerified ? 'account.verified' : 'account.notVerified') | transloco
                    }}</span>
                  } @else {
                    <span class="text-caption text-muted">{{ 'account.notSet' | transloco }}</span>
                  }
                </dd>
              </div>
            </dl>
          }
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-col">
            <h2 class="m-0 text-heading font-semibold">{{ 'account.devices' | transloco }}</h2>
            <span class="text-caption text-muted">{{ 'account.devicesSub' | transloco }}</span>
          </div>
          @if (devices.isLoading()) {
            <app-skeleton-rows [rows]="2" />
          } @else if (devices.error()) {
            <app-error-state [messageKey]="devicesError()" (retry)="devices.reload()" />
          } @else {
            @for (d of devices.value()?.data ?? []; track d.id) {
              <div
                class="flex flex-wrap items-center gap-3 rounded-row border px-3.5 py-3"
                [class]="d.current ? 'border-ink bg-card' : 'border-transparent bg-row'"
              >
                <span
                  class="flex size-9 flex-none items-center justify-center rounded-full"
                  [class]="d.current ? 'bg-ink text-on-ink' : 'bg-card text-fg'"
                >
                  <app-icon [name]="d.platform === 'WEB' ? 'monitor' : 'phone'" [size]="16" />
                </span>
                <span class="flex min-w-0 flex-[1_1_200px] flex-col leading-snug">
                  <bdi dir="ltr" class="truncate text-start font-medium">{{ d.label }}</bdi>
                  <span class="num text-caption text-muted">
                    {{ 'account.platform.' + d.platform | transloco }} ·
                    {{
                      'account.lastSeen'
                        | transloco
                          : {
                              date:
                                (d.lastSeenAt
                                | lxDate: { dateStyle: 'medium', timeStyle: 'short' }),
                            }
                    }}
                  </span>
                </span>
                @if (d.current) {
                  <span
                    class="flex h-6 items-center rounded-full bg-positive-soft px-2.5 text-tag text-positive"
                  >
                    {{ 'account.current' | transloco }}
                  </span>
                }
              </div>
            } @empty {
              <app-empty-state icon="monitor" [title]="'account.devices' | transloco" />
            }
          }
        </section>
      </div>

      <!-- Parents (M6.1) follow on Lernova itself, across teachers. -->
      @if (!platform.brand()) {
        @if (isStudent()) {
          <app-my-parents />
        }
        <a
          routerLink="/family"
          class="flex items-center gap-1.5 self-start text-caption font-medium text-fg"
          ><app-icon name="users" [size]="15" />{{ 'family.accountLink' | transloco }}</a
        >
      }

      @if (workspaces.value()?.data; as list) {
        @if (list.length && !native) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'account.workspaces' | transloco }}
              </h2>
              @if (!hasCenter()) {
                <a
                  routerLink="/center"
                  class="flex items-center gap-1.5 text-caption font-medium text-fg"
                  ><app-icon name="building" [size]="15" />{{
                    'account.applyCenter' | transloco
                  }}</a
                >
              }
            </div>
            <ul class="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
              @for (w of list; track w.id) {
                <li>
                  <a
                    [routerLink]="linkOf(w)"
                    class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
                  >
                    <span
                      class="flex size-9 flex-none items-center justify-center rounded-full bg-card"
                      aria-hidden="true"
                    >
                      <app-icon [name]="w.type === 'CENTER' ? 'building' : 'user'" [size]="16" />
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col leading-snug">
                      <bdi class="truncate font-medium">{{ w.name }}</bdi>
                      <span class="text-caption text-muted"
                        >{{ 'admin.workspace.types.' + w.type | transloco }} ·
                        {{ 'account.workspaceState.' + w.status | transloco }}</span
                      >
                    </span>
                  </a>
                </li>
              }
            </ul>
          </section>
        }
        <!-- What the phone app adds of its own. -->
        <ng-content />
        @if (published) {
          <section class="flex flex-wrap gap-x-5 gap-y-2 rounded-card bg-card p-5 shadow-card">
            @for (d of documents; track d) {
              <button
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 font-medium text-fg underline-offset-4 hover:underline"
                (click)="reading.set(d)"
              >
                {{ 'legal.' + d | transloco }}
              </button>
            }
          </section>
          @if (reading(); as document) {
            @defer {
              <app-legal-sheet [document]="document" (closed)="reading.set(null)" />
            }
          }
        }
        @if (me.value()?.data; as u) {
          <app-delete-account [roles]="u.roles" [owner]="owner()" />
        }
      }
    </div>
  `,
})
export class AccountPage {
  protected readonly me = httpResource<{ data: CurrentUser }>(() => `${API}/me`);
  protected readonly devices = httpResource<{ data: DeviceSummary[] }>(() => `${API}/me/devices`);
  protected readonly workspaces = httpResource<{ data: WorkspaceSummary[] }>(
    () => `${API}/me/workspaces`,
  );
  protected readonly platform = inject(PlatformContext);
  protected readonly published = inject(OPERATOR) !== null;
  protected readonly documents: LegalDocument[] = ['terms', 'privacy'];
  /** One of them, open over the page. */
  protected readonly reading = signal<LegalDocument | null>(null);
  /** The phone app has no consoles (D124). */
  protected readonly native = inject(NATIVE_APP);
  protected readonly isStudent = computed(
    () => this.me.value()?.data.roles.includes('STUDENT') ?? false,
  );
  protected readonly hasCenter = computed(
    () => this.workspaces.value()?.data.some((w) => w.isOwner && w.type === 'CENTER') ?? false,
  );

  protected readonly owner = computed(
    () => this.workspaces.value()?.data.some((w) => w.isOwner && w.status !== 'REJECTED') ?? false,
  );

  protected readonly meError = computed(() => toApiError(this.me.error()).messageKey);
  protected readonly devicesError = computed(() => toApiError(this.devices.error()).messageKey);

  /** An active workspace opens its console; one being reviewed opens its application. */
  protected linkOf(w: WorkspaceSummary): string {
    if (w.status === 'ACTIVE') return `/w/${w.slug}`;
    return w.type === 'CENTER' ? '/center' : '/teacher';
  }

  protected tag(ok: boolean): string {
    const tone = ok ? 'bg-positive-soft text-positive' : 'bg-track text-muted';
    return `flex h-6 items-center rounded-full px-2.5 text-tag ${tone}`;
  }
}
