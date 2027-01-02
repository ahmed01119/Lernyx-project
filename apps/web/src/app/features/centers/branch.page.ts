import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { type BranchDetail, CENTER_LIMITS, type Room } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BranchDayCancel } from './branch-day-cancel';
import { BranchForm } from './branch-form';
import { BranchesApi } from './branches.api';
import { GovernoratePipe } from './governorate.pipe';

/** The room being edited; the id is `new` for the add row. */
interface RoomEdit {
  id: string;
  name: string;
  seats: string;
}

/**
 * One branch (M5.1): its details, archive or bring back, and its rooms with their seats. Rooms
 * are archived, never deleted; groups and sessions will point at them (M5.3).
 */
@Component({
  selector: 'app-branch-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    Alert,
    Autofocus,
    Button,
    FormField,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    BranchDayCancel,
    BranchForm,
    GovernoratePipe,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a routerLink=".." class="flex items-center gap-1.5 self-start text-caption text-muted">
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
          'branches.back' | transloco
        }}
      </a>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (branch(); as b) {
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex flex-col gap-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="m-0 text-title font-semibold">
                <bdi>{{ b.name }}</bdi>
              </h1>
              @if (b.archivedAt) {
                <span class="rounded-full bg-track px-2.5 py-1 text-tag font-medium text-muted">{{
                  'branches.archivedTag' | transloco
                }}</span>
              }
            </div>
            <span class="num text-caption text-muted">
              {{ b.rooms | lxCount: 'branches.roomCount' }} ·
              {{ b.seats | lxCount: 'branches.seatCount' }}
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            @if (atDoor() && !b.archivedAt && !editing()) {
              <a appButton variant="accent" size="sm" routerLink="door" data-door-link>
                <app-icon name="ticket" [size]="15" />{{ 'door.open' | transloco }}
              </a>
            }
            @if (canManage() && !editing()) {
              <div class="flex flex-wrap gap-2">
                @if (!b.archivedAt) {
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    (click)="editing.set(true)"
                  >
                    <app-icon name="pencil" [size]="15" />{{ 'branches.edit' | transloco }}
                  </button>
                }
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  [loading]="busy() === 'branch'"
                  (click)="toggleArchive(b)"
                >
                  <app-icon name="archive" [size]="15" />{{
                    (b.archivedAt ? 'branches.restore' : 'branches.archive') | transloco
                  }}
                </button>
              </div>
            }
          </div>
        </div>

        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            @if (editing()) {
              <h2 class="m-0 text-heading font-semibold">{{ 'branches.edit' | transloco }}</h2>
              <app-branch-form
                [branch]="b"
                (saved)="saved($event)"
                (canceled)="editing.set(false)"
              />
            } @else {
              <h2 class="m-0 text-heading font-semibold">{{ 'branches.details' | transloco }}</h2>
              <dl class="m-0 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'center.governorate' | transloco }}</dt>
                  <dd class="m-0 font-medium">{{ b.governorate | lxGovernorate }}</dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'branches.form.area' | transloco }}</dt>
                  <dd class="m-0 font-medium">
                    <bdi>{{ b.area ?? '—' }}</bdi>
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'branches.form.address' | transloco }}</dt>
                  <dd class="m-0 min-w-0 text-end font-medium">
                    <bdi>{{ b.address ?? '—' }}</bdi>
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'branches.form.phone' | transloco }}</dt>
                  <dd class="num m-0 font-medium" dir="ltr">{{ b.phone ?? '—' }}</dd>
                </div>
              </dl>
              @if (b.mapUrl) {
                <a
                  [href]="b.mapUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex items-center gap-1.5 self-start text-caption font-medium text-fg"
                  ><app-icon name="map-pin" [size]="15" />{{ 'branches.openMap' | transloco
                  }}<app-icon name="external-link" [size]="13"
                /></a>
              }
            }
          </section>

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'branches.roomsTitle' | transloco }}
              </h2>
              @if (canManage() && !b.archivedAt && edit()?.id !== 'new') {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [disabled]="b.roomList.length >= roomLimit"
                  (click)="startRoom(null)"
                >
                  <app-icon name="plus" [size]="15" />{{ 'branches.addRoom' | transloco }}
                </button>
              }
            </div>

            @if (edit()?.id === 'new') {
              <ng-container *ngTemplateOutlet="roomForm" />
            }

            @for (r of b.roomList; track r.id) {
              @if (edit()?.id === r.id) {
                <ng-container *ngTemplateOutlet="roomForm" />
              } @else {
                <div
                  class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3"
                  [class.opacity-60]="!!r.archivedAt"
                  [attr.data-room]="r.name"
                >
                  <span class="flex min-w-0 flex-1 flex-col leading-snug">
                    <bdi class="truncate font-medium">{{ r.name }}</bdi>
                    <span class="num text-caption text-muted">
                      {{ r.seats | lxCount: 'branches.seatCount' }}
                      @if (r.archivedAt) {
                        · {{ 'branches.archivedTag' | transloco }}
                      }
                    </span>
                  </span>
                  @if (canManage() && !b.archivedAt) {
                    @if (!r.archivedAt) {
                      <button
                        type="button"
                        class="flex size-8 items-center justify-center rounded-full text-muted hover:bg-card hover:text-fg"
                        [attr.aria-label]="'branches.editRoom' | transloco: { name: r.name }"
                        (click)="startRoom(r)"
                      >
                        <app-icon name="pencil" [size]="15" />
                      </button>
                    }
                    <button
                      type="button"
                      class="flex h-8 items-center rounded-full px-3 text-caption text-muted hover:bg-card hover:text-fg"
                      [disabled]="busy() === r.id"
                      (click)="toggleRoom(r)"
                    >
                      {{ (r.archivedAt ? 'branches.restore' : 'branches.archive') | transloco }}
                    </button>
                  }
                </div>
              }
            } @empty {
              @if (edit()?.id !== 'new') {
                <app-empty-state
                  icon="building"
                  [title]="'branches.noRooms' | transloco"
                  [body]="'branches.noRoomsBody' | transloco"
                />
              }
            }
          </section>
        </div>

        <ng-template #roomForm>
          <form
            class="flex flex-col gap-3 rounded-row border border-ink p-3.5"
            (submit)="$event.preventDefault(); saveRoom(b)"
            novalidate
          >
            <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <app-field
                for="room-name"
                [label]="'branches.roomName' | transloco"
                [error]="roomError('name')"
              >
                <input
                  #nameBox
                  appAutofocus
                  id="room-name"
                  class="lx-input"
                  maxlength="40"
                  [value]="edit()!.name"
                  (input)="patch({ name: nameBox.value })"
                />
              </app-field>
              <app-field
                for="room-seats"
                [label]="'branches.seats' | transloco"
                [error]="roomError('seats')"
              >
                <input
                  #seatsBox
                  id="room-seats"
                  class="lx-input num"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  [attr.max]="maxSeats"
                  dir="ltr"
                  [value]="edit()!.seats"
                  (input)="patch({ seats: seatsBox.value })"
                />
              </app-field>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="submit"
                variant="accent"
                size="sm"
                [loading]="busy() === 'room'"
              >
                {{ 'common.save' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="edit.set(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </form>
        </ng-template>
        @if (canSchedule() && !b.archivedAt) {
          <app-branch-day-cancel [branchId]="b.id" />
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class BranchPage implements OnInit {
  private readonly api = inject(BranchesApi);
  private readonly workspace = inject(WorkspaceContext);

  /** From the address. */
  readonly branchId = input.required<string>();

  protected readonly branch = signal<BranchDetail | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal(false);
  protected readonly edit = signal<RoomEdit | null>(null);
  protected readonly busy = signal<string | null>(null);
  private readonly roomErrors = signal<{ field: string; code: string }[]>([]);
  private readonly tried = signal(false);

  protected readonly roomLimit = CENTER_LIMITS.roomsPerBranch;
  protected readonly maxSeats = CENTER_LIMITS.maxSeats;
  protected readonly canManage = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.branch.manage');
  });
  /** Who cancels a whole day's sessions (M5.7). */
  protected readonly canSchedule = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.schedule.manage');
  });
  /** Who may check students in at the door (M5.6b): sees every group and marks attendance. */
  protected readonly atDoor = computed(() => {
    this.workspace.access();
    return (
      this.workspace.can('centers.group.view_all') &&
      (this.workspace.can('centers.attendance.mark') ||
        this.workspace.can('centers.attendance.edit'))
    );
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.branch.set(await this.api.branch(this.branchId()));
    } catch (e) {
      this.failed.set(toApiError(e).messageKey);
    }
  }

  protected saved(branch: BranchDetail): void {
    this.branch.set(branch);
    this.editing.set(false);
  }

  protected async toggleArchive(b: BranchDetail): Promise<void> {
    await this.run('branch', () => this.api.setArchived(b.id, !b.archivedAt));
  }

  protected async toggleRoom(r: Room): Promise<void> {
    await this.run(r.id, () => this.api.setRoomArchived(r.id, !r.archivedAt));
  }

  protected startRoom(r: Room | null): void {
    this.tried.set(false);
    this.roomErrors.set([]);
    this.edit.set(
      r ? { id: r.id, name: r.name, seats: String(r.seats) } : { id: 'new', name: '', seats: '' },
    );
  }

  protected patch(change: Partial<RoomEdit>): void {
    this.edit.update((e) => (e ? { ...e, ...change } : e));
    this.roomErrors.set([]);
  }

  /** The API's code for a room field, else the client check's once a save was tried. */
  protected roomError(field: 'name' | 'seats'): string | null {
    const server = this.roomErrors().find((e) => e.field === field)?.code;
    if (server) return server;
    if (!this.tried()) return null;
    const e = this.edit();
    if (!e) return null;
    if (field === 'name') return e.name.trim() ? null : 'REQUIRED';
    if (!e.seats.trim()) return 'REQUIRED';
    return this.seats(e) === null ? 'INVALID' : null;
  }

  protected async saveRoom(b: BranchDetail): Promise<void> {
    const e = this.edit();
    if (!e) return;
    this.tried.set(true);
    const seats = this.seats(e);
    if (!e.name.trim() || seats === null) return;
    const body = { name: e.name.trim(), seats };
    const ok = await this.run('room', () =>
      e.id === 'new' ? this.api.addRoom(b.id, body) : this.api.updateRoom(e.id, body),
    );
    if (ok) this.edit.set(null);
  }

  private seats(e: RoomEdit): number | null {
    const n = Number(e.seats);
    return /^\d+$/.test(e.seats.trim()) && n >= 1 && n <= CENTER_LIMITS.maxSeats ? n : null;
  }

  private async run(key: string, call: () => Promise<BranchDetail>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(key);
    this.error.set(null);
    try {
      this.branch.set(await call());
      return true;
    } catch (e) {
      const error = toApiError(e);
      if (key === 'room' && error.fieldErrors.length) this.roomErrors.set(error.fieldErrors);
      else this.error.set(error.messageKey);
      return false;
    } finally {
      this.busy.set(null);
    }
  }
}
