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
import {
  type EnrolledStudent,
  type EnrollResult,
  type GroupStudents,
  type LocalizedName,
  type TransferTarget,
  WITHDRAW_REASONS,
  type WithdrawReason,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { SkeletonRows } from '../../shared/ui/states';
import { nameIn } from '../public/public-text';
import { GroupsApi } from './groups.api';
import { SlotPipe } from './schedule-format';

/** What a finished move or ending gives back to the students section. */
export type MoveDone =
  | { kind: 'moved'; result: EnrollResult; to: string }
  | { kind: 'ended'; result: GroupStudents }
  | { kind: 'waiting'; to: string };

/**
 * Moving one student to another group, or ending their place (M5.5c, D105), under the student's
 * row. Groups of the same subject and grade come first; another subject or grade is allowed with a
 * warning. A full group cannot take the student, but can put them on its waitlist while they keep
 * their place here.
 */
@Component({
  selector: 'app-student-move-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon, SkeletonRows, SlotPipe],
  template: `
    <div class="flex flex-col gap-3 rounded-row bg-card p-3.5" data-move-panel>
      @if (mode() === 'move') {
        <strong class="text-caption font-semibold">{{ 'transfer.choose' | transloco }}</strong>
        @if (loading()) {
          <app-skeleton-rows [rows]="2" />
        } @else if (!targets().length) {
          <p class="m-0 text-caption text-muted">{{ 'transfer.none' | transloco }}</p>
        } @else {
          <ul
            class="m-0 flex max-h-80 list-none flex-col gap-2 overflow-y-auto p-0"
            role="radiogroup"
          >
            @for (t of targets(); track t.id) {
              <li>
                <label
                  class="flex cursor-pointer flex-col gap-1 rounded-row border px-3 py-2 text-caption"
                  [class]="chosen() === t.id ? 'border-accent bg-row' : 'border-line'"
                  [attr.data-target]="t.name"
                >
                  <span class="flex flex-wrap items-center justify-between gap-2">
                    <span class="flex items-center gap-2">
                      <input
                        type="radio"
                        name="move-target"
                        [value]="t.id"
                        [checked]="chosen() === t.id"
                        (change)="chosen.set(t.id)"
                      />
                      <strong class="font-semibold"
                        ><bdi>{{ t.name }}</bdi></strong
                      >
                    </span>
                    <span class="num" [class]="t.free ? 'text-positive' : 'text-accent'">{{
                      t.free
                        ? ('transfer.free' | transloco: { n: t.free })
                        : ('transfer.full' | transloco)
                    }}</span>
                  </span>
                  <span class="text-muted"
                    >{{ name(t.subject) }} · {{ name(t.grade) }} ·
                    <bdi>{{ t.teacherName }}</bdi></span
                  >
                  @if (t.slots.length) {
                    <span class="num text-muted">
                      @for (s of t.slots; track $index) {
                        <span class="me-2 inline-block">{{ s | lxSlot }}</span>
                      }
                    </span>
                  }
                  @if (!t.sameTrack) {
                    <span class="flex items-center gap-1 text-accent" data-other-track>
                      <app-icon name="alert" [size]="13" />{{ 'transfer.otherTrack' | transloco }}
                    </span>
                  }
                </label>
              </li>
            }
          </ul>
        }
      } @else {
        <strong class="text-caption font-semibold">{{ 'withdraw.title' | transloco }}</strong>
        <fieldset class="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend class="mb-1 text-caption text-muted">{{ 'withdraw.reason' | transloco }}</legend>
          @for (r of reasons; track r) {
            <label
              class="flex cursor-pointer items-center gap-2 text-caption"
              [attr.data-reason]="r"
            >
              <input
                type="radio"
                name="end-reason"
                [value]="r"
                [checked]="reason() === r"
                (change)="reason.set(r)"
              />
              {{ 'withdraw.reasons.' + r | transloco }}
            </label>
          }
        </fieldset>
        <label class="flex flex-col gap-1 text-caption">
          <span class="text-muted">{{ 'withdraw.note' | transloco }}</span>
          <input
            class="lx-input"
            maxlength="200"
            [value]="note()"
            (input)="note.set($any($event.target).value)"
            data-end-note
          />
        </label>
      }

      @if (error(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      <div class="flex flex-wrap gap-2">
        @if (mode() === 'move') {
          @if (target(); as t) {
            @if (t.free) {
              <button
                appButton
                type="button"
                variant="accent"
                size="sm"
                [loading]="busy()"
                (click)="move(t)"
                data-move-save
              >
                {{ 'transfer.save' | transloco: { group: t.name } }}
              </button>
            } @else {
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                [loading]="busy()"
                (click)="wait(t)"
                data-move-wait
              >
                <app-icon name="clock" [size]="14" />{{ 'transfer.wait' | transloco }}
              </button>
            }
          }
        } @else {
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            [loading]="busy()"
            [disabled]="!reason()"
            (click)="end()"
            data-end-save
          >
            {{ 'withdraw.save' | transloco }}
          </button>
        }
        <button appButton type="button" variant="ghost" size="sm" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </div>
  `,
})
export class StudentMovePanel implements OnInit {
  private readonly api = inject(GroupsApi);
  private readonly language = inject(LanguageService);

  readonly groupId = input.required<string>();
  readonly student = input.required<EnrolledStudent>();
  readonly mode = input.required<'move' | 'end'>();
  readonly done = output<MoveDone>();
  readonly cancelled = output<void>();

  protected readonly reasons = WITHDRAW_REASONS;
  protected readonly targets = signal<TransferTarget[]>([]);
  protected readonly loading = signal(false);
  protected readonly chosen = signal<string | null>(null);
  protected readonly reason = signal<WithdrawReason | null>(null);
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly target = computed(() => this.targets().find((t) => t.id === this.chosen()));

  ngOnInit(): void {
    if (this.mode() === 'move') void this.loadTargets();
  }

  private async loadTargets(): Promise<void> {
    this.loading.set(true);
    try {
      this.targets.set(await this.api.transferTargets(this.groupId()));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async move(t: TransferTarget): Promise<void> {
    await this.run(async () => {
      const result = await this.api.transfer(this.student().enrollmentId, t.id);
      this.done.emit({ kind: 'moved', result, to: t.name });
    });
  }

  /** A full group: the student waits for its place and keeps this one meanwhile. */
  protected async wait(t: TransferTarget): Promise<void> {
    await this.run(async () => {
      await this.api.wait(t.id, { phone: this.student().phone });
      this.done.emit({ kind: 'waiting', to: t.name });
    });
  }

  protected async end(): Promise<void> {
    const reason = this.reason();
    if (!reason) return;
    await this.run(async () => {
      const note = this.note().trim() || undefined;
      const result = await this.api.withdraw(this.student().enrollmentId, { reason, note });
      this.done.emit({ kind: 'ended', result });
    });
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}
