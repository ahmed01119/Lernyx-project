import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import type { LiveAttendance } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { GroupLiveApi, LiveApi } from './live.api';

type Tab = 'present' | 'absent';

/** Names shown before "show more". */
const STEP = 50;
/** The rooms are looked at every minute; so is this list while the class is open. */
const REFRESH_MS = 60_000;

/** Who came to a live class and for how long, and who did not (M7.2). */
@Component({
  selector: 'app-live-attendance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, Button, Segmented, ErrorState, SkeletonRows],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <div class="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <h2 class="m-0 text-heading font-semibold">{{ 'live.attendance.title' | transloco }}</h2>
        <span class="text-caption text-muted">{{
          (open() ? 'live.attendance.hintOpen' : 'live.attendance.hint') | transloco
        }}</span>
      </div>
      @if (list()) {
        <app-segmented
          class="w-full max-w-[320px]"
          [options]="tabs()"
          [label]="'live.attendance.title' | transloco"
          [value]="tab()"
          (valueChange)="pick($event)"
        />
      }
    </div>

    @if (list()) {
      @if (shown().length) {
        <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
          @for (s of shown(); track s.id) {
            <li class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3">
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate font-medium"
                  ><bdi>{{ s.name }}</bdi></span
                >
                @if (s.firstJoinedAt && s.lastSeenAt) {
                  <span class="num text-caption text-muted">
                    @if (s.inRoom) {
                      {{
                        'live.attendance.since'
                          | transloco: { from: (s.firstJoinedAt | lxDate: clock) }
                      }}
                    } @else {
                      {{
                        'live.attendance.fromTo'
                          | transloco
                            : {
                                from: (s.firstJoinedAt | lxDate: clock),
                                to: (s.lastSeenAt | lxDate: clock),
                              }
                      }}
                    }
                  </span>
                }
                @if (!s.holds) {
                  <span class="text-caption text-muted">{{
                    (group() ? 'live.attendance.visitorGroup' : 'live.attendance.visitor')
                      | transloco
                  }}</span>
                }
                @if (s.noAccount) {
                  <span class="text-caption text-muted">{{
                    'live.attendance.noAccount' | transloco
                  }}</span>
                }
              </span>
              @if (s.minutes) {
                <span
                  class="num flex-none text-caption font-medium"
                  [class.text-positive]="s.inRoom"
                  >{{ s.minutes | lxCount: 'live.minutes' }}</span
                >
              }
            </li>
          }
        </ul>
        @if (shown().length < people().length) {
          <button
            appButton
            type="button"
            variant="ghost"
            size="sm"
            class="self-center"
            (click)="limit.set(limit() + step)"
          >
            {{ 'live.attendance.more' | transloco }}
          </button>
        }
      } @else {
        <p class="m-0 text-caption text-muted">
          {{
            'live.attendance.none.' + tab() + (group() && tab() === 'absent' ? 'Group' : '')
              | transloco
          }}
        </p>
      }
    } @else if (loadError(); as e) {
      <app-error-state [messageKey]="e" (retry)="load(liveId())" />
    } @else {
      <app-skeleton-rows [rows]="3" />
    }
  `,
})
export class LiveAttendanceList {
  private readonly api = inject(LiveApi);
  private readonly groups = inject(GroupLiveApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly liveId = input.required<string>();
  /** `liveId` is a center group's session (M7.4), not a course's class. */
  readonly group = input(false);
  /** The class is going on: the list keeps itself up to date. */
  readonly open = input(false);

  protected readonly step = STEP;
  protected readonly clock = { timeStyle: 'short' } as const;
  protected readonly list = signal<LiveAttendance | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly tab = signal<Tab>('present');
  protected readonly limit = signal(STEP);

  protected readonly people = computed(() => this.list()?.[this.tab()] ?? []);
  protected readonly shown = computed(() => this.people().slice(0, this.limit()));
  protected readonly tabs = computed<SegmentOption<Tab>[]>(() => {
    this.language.lang();
    const list = this.list();
    return (['present', 'absent'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`live.attendance.${value}`, {
        n: this.language.formatNumber(list?.[value].length ?? 0),
      }),
    }));
  });

  constructor() {
    // Read again when the class opens or ends, and every minute in between.
    effect((onCleanup) => {
      const id = this.liveId();
      void this.load(id);
      if (!this.open()) return;
      const timer = setInterval(() => void this.load(id), REFRESH_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected pick(tab: Tab): void {
    this.tab.set(tab);
    this.limit.set(STEP);
  }

  protected async load(id: string): Promise<void> {
    this.loadError.set(null);
    try {
      const list = await (this.group() ? this.groups : this.api).attendance(id);
      if (id === this.liveId()) this.list.set(list);
    } catch (e) {
      // A list already shown stays; it is read again in a minute.
      if (id === this.liveId()) this.loadError.set(toApiError(e).messageKey);
    }
  }
}
