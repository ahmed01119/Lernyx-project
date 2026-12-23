import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import type { ActivityEntry, MemberSummary, StaffOverviewEntry } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { TeamApi } from './team.api';

const WHEN = { dateStyle: 'medium', timeStyle: 'short' } as const;

/**
 * What the assistants did (D67): per assistant, last activity and action counts, and every action
 * newest first. The owner's own actions are not part of it.
 */
@Component({
  selector: 'app-team-activity',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Button, EmptyState, ErrorState, SkeletonRows],
  template: `
    <div class="flex flex-col gap-4">
      @if (showOverview()) {
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'team.activity.overview' | transloco }}</h2>
          @if (overview(); as list) {
            @if (list.length) {
              <div class="overflow-x-auto">
                <table class="w-full border-collapse text-caption">
                  <thead>
                    <tr class="text-start text-tag text-muted">
                      <th class="py-2 pe-4 text-start font-medium">
                        {{ 'team.activity.member' | transloco }}
                      </th>
                      <th class="py-2 pe-4 text-start font-medium">
                        {{ 'team.activity.last' | transloco }}
                      </th>
                      <th class="py-2 pe-4 text-end font-medium">
                        {{ 'team.activity.days7' | transloco }}
                      </th>
                      <th class="py-2 pe-4 text-end font-medium">
                        {{ 'team.activity.days30' | transloco }}
                      </th>
                      <th class="py-2 text-start font-medium">
                        {{ 'team.activity.top' | transloco }}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (o of list; track o.memberId) {
                      <tr class="border-t border-line">
                        <td class="py-2.5 pe-4 font-medium">
                          <bdi>{{ o.fullName }}</bdi>
                        </td>
                        <td class="num py-2.5 pe-4 text-muted">
                          {{
                            o.lastActiveAt
                              ? (o.lastActiveAt | lxDate)
                              : ('team.members.neverActive' | transloco)
                          }}
                        </td>
                        <td class="num py-2.5 pe-4 text-end">{{ o.actionsLast7Days }}</td>
                        <td class="num py-2.5 pe-4 text-end">{{ o.actionsLast30Days }}</td>
                        <td class="py-2.5 text-muted">
                          @for (t of o.topActions; track t.action; let last = $last) {
                            <span class="num">{{ actionLabel(t.action) }} ({{ t.count }})</span>
                            @if (!last) {
                              <span>، </span>
                            }
                          } @empty {
                            –
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="m-0 text-caption text-muted">{{ 'team.activity.noStaff' | transloco }}</p>
            }
          } @else if (overviewError(); as e) {
            <app-error-state [messageKey]="e" (retry)="loadOverview()" />
          } @else {
            <app-skeleton-rows [rows]="3" />
          }
        </section>
      }

      @if (showFeed()) {
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 class="m-0 text-heading font-semibold">{{ 'team.activity.feed' | transloco }}</h2>
            @if (staff().length > 1) {
              <label class="flex items-center gap-2 text-caption text-muted">
                {{ 'team.activity.by' | transloco }}
                <select class="lx-input h-9 max-w-56" (change)="filter($any($event.target).value)">
                  <option value="">{{ 'team.activity.everyone' | transloco }}</option>
                  @for (m of staff(); track m.id) {
                    <option [value]="m.id" [selected]="m.id === memberId()">
                      {{ m.fullName }}
                    </option>
                  }
                </select>
              </label>
            }
          </div>
          @if (feedError(); as e) {
            <app-error-state [messageKey]="e" (retry)="loadFeed()" />
          } @else if (feed(); as list) {
            @if (list.length) {
              <ol class="m-0 flex list-none flex-col p-0">
                @for (e of list; track e.id) {
                  <li
                    class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-line py-2.5 first:border-t-0"
                  >
                    <span class="text-caption font-medium"
                      ><bdi>{{ e.actorName }}</bdi></span
                    >
                    <span class="flex-1 text-caption">{{ actionLabel(e.action) }}</span>
                    <span class="num text-tag text-muted">{{ e.occurredAt | lxDate: when }}</span>
                  </li>
                }
              </ol>
              @if (next()) {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  class="self-center"
                  [loading]="loadingMore()"
                  (click)="more()"
                >
                  {{ 'team.activity.more' | transloco }}
                </button>
              }
            } @else {
              <app-empty-state
                icon="clock"
                [title]="'team.activity.emptyTitle' | transloco"
                [body]="'team.activity.emptyBody' | transloco"
              />
            }
          } @else {
            <app-skeleton-rows [rows]="4" />
          }
        </section>
      }
    </div>
  `,
})
export class TeamActivity implements OnInit {
  private readonly api = inject(TeamApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly members = input.required<MemberSummary[]>();
  readonly showOverview = input(false);
  readonly showFeed = input(false);

  protected readonly when = WHEN;
  protected readonly overview = signal<StaffOverviewEntry[] | null>(null);
  protected readonly overviewError = signal<string | null>(null);
  protected readonly feed = signal<ActivityEntry[] | null>(null);
  protected readonly feedError = signal<string | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly loadingMore = signal(false);
  protected readonly memberId = signal('');
  private asked = 0;

  protected readonly staff = computed(() => this.members().filter((m) => !m.isOwner));

  ngOnInit(): void {
    if (this.showOverview()) void this.loadOverview();
    if (this.showFeed()) void this.loadFeed();
  }

  /** The action in words; one without words yet shows as recorded. */
  protected actionLabel(action: string): string {
    this.language.lang();
    const key = `admin.audit.actions.${action.replaceAll('.', '_')}`;
    const text = this.transloco.translate(key);
    return text === key ? action : text;
  }

  protected async loadOverview(): Promise<void> {
    this.overviewError.set(null);
    try {
      this.overview.set(await this.api.overview());
    } catch (e) {
      this.overviewError.set(toApiError(e).messageKey);
    }
  }

  protected async loadFeed(): Promise<void> {
    const mine = ++this.asked;
    this.feedError.set(null);
    this.feed.set(null);
    try {
      const page = await this.api.activity({ memberId: this.memberId() || undefined });
      if (mine !== this.asked) return;
      this.feed.set(page.data);
      this.next.set(page.nextCursor);
    } catch (e) {
      if (mine === this.asked) this.feedError.set(toApiError(e).messageKey);
    }
  }

  protected filter(memberId: string): void {
    this.memberId.set(memberId);
    void this.loadFeed();
  }

  protected async more(): Promise<void> {
    const cursor = this.next();
    if (!cursor) return;
    const mine = this.asked;
    this.loadingMore.set(true);
    try {
      const page = await this.api.activity({ memberId: this.memberId() || undefined, cursor });
      if (mine !== this.asked) return;
      this.feed.update((list) => [...(list ?? []), ...page.data]);
      this.next.set(page.nextCursor);
    } catch {
      // The button stays, to try again.
    } finally {
      this.loadingMore.set(false);
    }
  }
}
