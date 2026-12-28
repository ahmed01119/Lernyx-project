import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { BranchDetail, BranchList } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BranchForm } from './branch-form';
import { BranchesApi } from './branches.api';
import { GovernoratePipe } from './governorate.pipe';

type View = 'open' | 'archived';

/**
 * A center's branches (M5.1, D96): open ones against the plan's limit, archived ones apart. Each
 * card shows the rooms and seats it has; holders of `centers.branch.manage` add branches.
 */
@Component({
  selector: 'app-branches-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxNumberPipe,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    BranchForm,
    GovernoratePipe,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'branches.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'branches.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (usage(); as u) {
            <span
              class="num rounded-full px-3 py-1.5 text-caption"
              [class]="u.used >= u.limit ? 'bg-accent-soft text-accent-text' : 'bg-row'"
              data-usage
              >{{ 'branches.usage' | transloco: { used: u.used, limit: u.limit } }}</span
            >
          }
          @if (canManage() && !adding()) {
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [disabled]="full()"
              (click)="adding.set(true)"
            >
              <app-icon name="plus" [size]="16" />{{ 'branches.add' | transloco }}
            </button>
          }
        </div>
      </div>

      @if (full() && canManage() && view() === 'open') {
        <p class="m-0 rounded-row bg-row px-3.5 py-2.5 text-caption">
          {{ 'branches.full' | transloco }}
        </p>
      }

      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'branches.new' | transloco }}</h2>
          <app-branch-form (saved)="created($event)" (canceled)="adding.set(false)" />
        </section>
      }

      <app-segmented
        class="w-full self-start sm:w-72"
        [options]="views()"
        [label]="'branches.title' | transloco"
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
      } @else if (list()!.branches.length) {
        <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
          @for (b of list()!.branches; track b.id) {
            <li>
              <a
                [routerLink]="[b.id]"
                class="flex h-full flex-col gap-4 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-200 hover:-translate-y-0.5"
                [attr.data-branch]="b.name"
              >
                <div class="flex items-start gap-3">
                  <span
                    class="flex size-10 flex-none items-center justify-center rounded-full bg-ink text-on-ink"
                    aria-hidden="true"
                  >
                    <app-icon name="building" [size]="18" />
                  </span>
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <h2 class="m-0 truncate text-heading font-semibold">
                      <bdi>{{ b.name }}</bdi>
                    </h2>
                    <span class="flex items-center gap-1 text-caption text-muted">
                      <app-icon name="map-pin" [size]="13" />
                      @if (b.area) {
                        <bdi>{{ b.area }}</bdi> ·
                      }
                      {{ b.governorate | lxGovernorate }}
                    </span>
                  </div>
                </div>
                <dl class="m-0 mt-auto grid grid-cols-2 gap-2">
                  <div class="flex flex-col gap-0.5 rounded-row bg-row px-3.5 py-2.5">
                    <dt class="text-tag text-muted">{{ 'branches.rooms' | transloco }}</dt>
                    <dd class="num m-0 text-body font-semibold">{{ b.rooms | lxNumber }}</dd>
                  </div>
                  <div class="flex flex-col gap-0.5 rounded-row bg-row px-3.5 py-2.5">
                    <dt class="text-tag text-muted">{{ 'branches.seats' | transloco }}</dt>
                    <dd class="num m-0 text-body font-semibold">{{ b.seats | lxNumber }}</dd>
                  </div>
                </dl>
              </a>
            </li>
          }
        </ul>
      } @else {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="building"
            [title]="'branches.empty.' + view() | transloco"
            [body]="view() === 'open' ? ('branches.emptyBody' | transloco) : ''"
          />
        </section>
      }
    </div>
  `,
})
export class BranchesPage {
  private readonly api = inject(BranchesApi);
  private readonly router = inject(Router);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly view = signal<View>('open');
  protected readonly list = signal<BranchList | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly adding = signal(false);

  protected readonly canManage = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.branch.manage');
  });
  protected readonly usage = computed(() => this.list()?.usage ?? null);
  protected readonly full = computed(() => {
    const u = this.usage();
    return !!u && u.used >= u.limit;
  });
  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    return [
      { value: 'open', label: this.transloco.translate('branches.view.open') },
      { value: 'archived', label: this.transloco.translate('branches.view.archived') },
    ];
  });

  /** Answers to an older view are dropped. */
  private request = 0;

  constructor() {
    effect(() => {
      this.view();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    const id = ++this.request;
    this.list.set(null);
    this.failed.set(null);
    try {
      const list = await this.api.list(this.view() === 'archived');
      if (id === this.request) this.list.set(list);
    } catch {
      if (id === this.request) this.failed.set('state.errorBody');
    }
  }

  protected created(branch: BranchDetail): void {
    this.adding.set(false);
    void this.router.navigate([this.router.url.split('?')[0], branch.id]);
  }
}
