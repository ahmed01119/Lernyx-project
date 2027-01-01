import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { AccessTargetOption, CodeBatch } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxAccessPipe } from '../commerce/price-text';
import { StudentLimitNotice } from '../commerce/student-limit-notice';
import { BatchForm } from './batch-form';
import { CodesApi } from './codes.api';

/**
 * Prepaid code batches (M2.2a): each batch with how many of its codes were used, and a form to
 * make a new one. Seeing needs `commerce.code.view`; making `commerce.code.generate`.
 */
@Component({
  selector: 'app-codes-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxAccessPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    BatchForm,
    StudentLimitNotice,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'codes.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'codes.subtitle' | transloco }}</p>
        </div>
        @if (canGenerate && !adding()) {
          <button appButton type="button" variant="accent" (click)="startAdding()">
            <app-icon name="plus" [size]="18" />{{ 'codes.add' | transloco }}
          </button>
        }
      </div>

      <app-student-limit-notice from="code-batches" />

      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-col gap-0.5">
            <h2 class="m-0 text-heading font-semibold">{{ 'codes.add' | transloco }}</h2>
            <p class="m-0 text-caption text-muted">{{ 'codes.addHint' | transloco }}</p>
          </div>
          @if (targetsError(); as e) {
            <app-alert>{{ e | transloco }}</app-alert>
          } @else if (!targets()) {
            <app-skeleton-rows [rows]="3" />
          } @else if (!targets()!.length) {
            <p class="m-0 text-caption text-muted">{{ 'students.noTargets' | transloco }}</p>
          } @else {
            <app-batch-form
              [targets]="targets()!"
              (created)="opened($event)"
              (cancelled)="adding.set(false)"
            />
          }
        </section>
      }

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (!batches().length) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="ticket"
            [title]="'codes.emptyTitle' | transloco"
            [body]="'codes.emptyBody' | transloco"
          />
        </section>
      } @else {
        <ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
          @for (b of batches(); track b.id; let i = $index) {
            <li class="lx-rise" [style.--i]="i">
              <a
                [routerLink]="[b.id]"
                [relativeTo]="route"
                class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_32px_rgba(0,0,0,0.1)]"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col gap-1">
                    <strong class="text-heading font-semibold"
                      ><bdi>{{ b.label }}</bdi></strong
                    >
                    <span class="flex flex-wrap items-center gap-2 text-caption text-muted">
                      <span class="rounded-full bg-row px-2 py-0.5 text-tag font-medium">{{
                        'students.kind.' + b.target.kind | transloco
                      }}</span>
                      <bdi>{{ b.target.title }}</bdi>
                    </span>
                  </div>
                  @if (b.expired) {
                    <span
                      class="flex-none rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
                      >{{ 'codes.expired' | transloco }}</span
                    >
                  }
                </div>
                <div class="flex flex-col gap-1.5">
                  <span class="flex h-2 overflow-hidden rounded-full bg-row">
                    <span class="bg-positive" [style.width.%]="(b.redeemed / b.count) * 100"></span>
                    <span class="bg-fg/20" [style.width.%]="(b.disabled / b.count) * 100"></span>
                  </span>
                  <span class="num flex flex-wrap gap-x-3 text-caption text-muted">
                    <span>{{ b.redeemed | lxCount: 'codes.redeemedCount' }}</span>
                    <span>{{ b.available | lxCount: 'codes.availableCount' }}</span>
                    @if (b.disabled) {
                      <span>{{ b.disabled | lxCount: 'codes.disabledCount' }}</span>
                    }
                  </span>
                </div>
                <div
                  class="num mt-auto flex flex-wrap items-center justify-between gap-2 text-tag text-muted"
                >
                  <span>{{ b.access | lxAccess: 'CODE' }}</span>
                  <span>{{ b.createdAt | lxDate }}</span>
                </div>
              </a>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class CodesPage {
  private readonly api = inject(CodesApi);
  private readonly router = inject(Router);
  protected readonly route = inject(ActivatedRoute);
  protected readonly canGenerate = inject(WorkspaceContext).can('commerce.code.generate');

  protected readonly batches = signal<CodeBatch[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly targets = signal<AccessTargetOption[] | null>(null);
  protected readonly targetsError = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.batches.set(await this.api.list());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async startAdding(): Promise<void> {
    this.adding.set(true);
    if (this.targets()) return;
    this.targetsError.set(null);
    try {
      this.targets.set(await this.api.targets());
    } catch (e) {
      this.targetsError.set(toApiError(e).messageKey);
    }
  }

  /** A new batch opens on its own page, where it can be printed. */
  protected opened(batch: CodeBatch): void {
    void this.router.navigate([batch.id], { relativeTo: this.route });
  }
}
