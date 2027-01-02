import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  cairoToday,
  type ChildHolding,
  type ChildPage,
  type ComingUpItem,
  lastFullWeek,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ChildAssistant } from './child-assistant';
import { ChildMarks } from './child-marks';
import { GroupAttendanceList } from '../centers/group-attendance-list';
import { FamilyApi } from './family.api';

/**
 * One child, /family/:id (M6.1): what is coming up, how far they got with each teacher, and
 * their marks. Read only: nothing here opens a lesson or an attempt.
 */
@Component({
  selector: 'app-child-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    GroupAttendanceList,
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
    ChildAssistant,
    ChildMarks,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a routerLink="/family" class="self-start text-caption font-medium text-muted">{{
        'family.child.back' | transloco
      }}</a>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(id())" />
        </section>
      } @else if (page(); as p) {
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-0.5">
            <h1 class="m-0 text-title font-semibold break-words">
              <bdi>{{ p.child.name }}</bdi>
            </h1>
            <span class="num text-caption text-muted">{{
              'family.since' | transloco: { date: (p.child.since | lxDate) }
            }}</span>
          </div>
          @if (ending()) {
            <span class="flex items-center gap-2">
              <button appButton type="button" size="sm" [loading]="busy()" (click)="end()">
                {{ 'family.child.confirm' | transloco }}
              </button>
              <button appButton type="button" size="sm" variant="ghost" (click)="ending.set(false)">
                {{ 'common.cancel' | transloco }}
              </button>
            </span>
          } @else {
            <button appButton type="button" size="sm" variant="outline" (click)="ending.set(true)">
              {{ 'family.child.end' | transloco }}
            </button>
          }
        </div>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }

        <a
          [routerLink]="['/family', p.child.id, 'week', lastWeek]"
          class="flex items-center gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card"
        >
          <app-icon name="calendar" [size]="18" />
          <span class="font-medium">{{ 'family.week.open' | transloco }}</span>
        </a>

        @if (p.comingUp.length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'family.child.coming' | transloco }}</h2>
            <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
              @for (c of p.comingUp; track c.kind + (c.item?.id ?? c.target.id)) {
                <li class="flex flex-col rounded-row bg-row px-3.5 py-3">
                  <span class="truncate font-medium"
                    ><bdi>{{ c.item?.title ?? c.target.title }}</bdi></span
                  >
                  <span class="truncate text-caption text-muted"
                    ><bdi>{{ c.teacher.name }}</bdi></span
                  >
                  <span class="num text-caption font-medium">
                    {{ 'family.child.kind.' + c.kind | transloco }}
                    @if (whenOf(c); as at) {
                      {{ at | lxDate: (c.at ? exact : day) }}
                    }
                  </span>
                </li>
              }
            </ul>
          </section>
        }

        @for (t of p.teachers; track t.slug) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">
              <bdi>{{ t.name }}</bdi>
            </h2>
            <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
              @for (h of t.holdings; track h.id) {
                <li class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-3">
                  <span class="flex items-center gap-2">
                    <app-icon [name]="h.kind === 'COURSE' ? 'layers' : 'book'" [size]="16" />
                    <bdi class="min-w-0 truncate font-medium">{{ h.title }}</bdi>
                  </span>
                  @if (h.kind === 'COURSE') {
                    <span
                      class="block h-1.5 overflow-hidden rounded-full bg-track"
                      aria-hidden="true"
                    >
                      <span
                        class="block h-full rounded-full bg-ink"
                        [style.width.%]="share(h)"
                      ></span>
                    </span>
                    <span class="num text-caption text-muted">
                      {{
                        'family.child.lessons'
                          | transloco
                            : { done: (h.finished | lxNumber), all: (h.lessons | lxNumber) }
                      }}
                      ·
                      @if (h.lastWatchedAt) {
                        {{
                          'family.child.lastWatched'
                            | transloco: { date: (h.lastWatchedAt | lxDate) }
                        }}
                      } @else {
                        {{ 'family.child.neverWatched' | transloco }}
                      }
                    </span>
                  }
                  @if (h.endsOn) {
                    <span class="num text-caption text-muted">{{
                      'library.until' | transloco: { date: (h.endsOn | lxDate: day) }
                    }}</span>
                  }
                </li>
              }
            </ul>
          </section>
        } @empty {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="layers"
              [title]="'family.child.nothing' | transloco"
              [body]="'family.child.nothingBody' | transloco"
            />
          </section>
        }

        @if (p.attendance.length) {
          <section
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
            data-child-attendance
          >
            <h2 class="m-0 text-heading font-semibold">
              {{ 'family.child.attendance' | transloco }}
            </h2>
            <app-group-attendance-list [groups]="p.attendance" />
          </section>
        }

        @if (p.marks.length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'family.child.marks' | transloco }}</h2>
            <app-child-marks [marks]="p.marks" />
          </section>
        }

        @if (!native) {
          <app-child-assistant [childId]="p.child.id" />
        }
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class ChildOverviewPage {
  private readonly api = inject(FamilyApi);
  private readonly router = inject(Router);
  /** The assistant is not in the phone app (D124 rule 6). */
  protected readonly native = inject(NATIVE_APP);

  readonly id = input.required<string>();
  protected readonly page = signal<ChildPage | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly lastWeek = lastFullWeek(cairoToday());
  protected readonly ending = signal(false);
  protected readonly busy = signal(false);
  protected readonly exact = { dateStyle: 'medium', timeStyle: 'short' } as const;
  /** Last days are calendar days. */
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;

  constructor() {
    effect(() => void this.load(this.id()));
  }

  protected async load(id: string): Promise<void> {
    this.loadError.set(null);
    this.page.set(null);
    try {
      const page = await this.api.child(id);
      if (id === this.id()) this.page.set(page);
    } catch (e) {
      if (id === this.id()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected share(h: ChildHolding): number {
    return h.lessons ? ((h.finished ?? 0) / h.lessons) * 100 : 0;
  }

  protected whenOf(c: ComingUpItem): string | null {
    return c.at ?? c.endsOn;
  }

  protected async end(): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      await this.api.removeChild(this.id());
      await this.router.navigate(['/family']);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
