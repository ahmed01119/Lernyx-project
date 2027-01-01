import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type AdminPlatform, PLATFORM_REJECT_REASON_MAX } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { OwnPlatformApi } from '../own-platform/own-platform.api';
import { PlatformPreview } from '../own-platform/platform-preview';

type View = 'pending' | 'live' | 'all';
type Form = { id: string; kind: 'reject' | 'suspend' };

/** Teachers' own platforms (M2.5a): approve or refuse requests, stop or resume live ones. */
@Component({
  selector: 'app-admin-platforms',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Button,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PlatformPreview,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.platforms.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.platforms.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        class="w-full max-w-md"
        [options]="views()"
        [value]="view()"
        [label]="'admin.platforms.title' | transloco"
        (valueChange)="show($event)"
      />

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (items(); as list) {
        <ul class="m-0 flex list-none flex-col gap-3 p-0">
          @for (p of list; track p.workspace.id) {
            <li
              class="grid gap-5 rounded-card bg-card p-5 shadow-card lg:grid-cols-[minmax(0,1fr)_380px]"
            >
              <div class="flex min-w-0 flex-col gap-3">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a
                    [routerLink]="['/admin/workspaces', p.workspace.id]"
                    class="text-body font-semibold text-fg"
                    ><bdi>{{ p.workspace.name }}</bdi></a
                  >
                  <span class="rounded-full bg-ink px-2.5 py-1 text-tag text-on-ink" data-kind>{{
                    'admin.platforms.kind.' + p.workspace.type | transloco
                  }}</span>
                  <span class="rounded-full bg-row px-2.5 py-1 text-tag">{{
                    'ownPlatform.badge.' + p.state | transloco
                  }}</span>
                  @if (!p.allowed) {
                    <span
                      class="rounded-full bg-accent-soft px-2.5 py-1 text-tag text-accent-text"
                      >{{ 'admin.platforms.planMissing' | transloco }}</span
                    >
                  }
                  <time class="num ms-auto text-tag text-muted" [attr.datetime]="p.updatedAt">{{
                    p.updatedAt | lxDate: moment
                  }}</time>
                </div>

                <dl class="m-0 grid gap-2 text-caption sm:grid-cols-2">
                  @if (p.live; as live) {
                    <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
                      <dt class="text-tag text-muted">{{ 'admin.platforms.live' | transloco }}</dt>
                      <dd class="m-0">
                        <bdi class="font-semibold">{{ live.name }}</bdi><br />
                        <a
                          [href]="siteUrl(live.host)"
                          target="_blank"
                          rel="noopener"
                          dir="ltr"
                          class="text-inherit underline underline-offset-2"
                          >{{ live.host }}</a
                        >
                      </dd>
                    </div>
                  }
                  @if (p.request; as r) {
                    <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
                      <dt class="text-tag text-muted">
                        {{ 'admin.platforms.asked.' + r.state | transloco }}
                      </dt>
                      <dd class="m-0">
                        <bdi class="font-semibold">{{ r.name }}</bdi><br />
                        <bdi dir="ltr">{{ r.address }}.{{ p.domain }}</bdi>
                        @if (r.reason) {
                          <br /><span class="text-muted"
                            ><bdi>{{ r.reason }}</bdi></span
                          >
                        }
                      </dd>
                    </div>
                  }
                </dl>
                @if (p.suspendedReason) {
                  <p class="m-0 text-caption text-accent-text">
                    {{ 'admin.platforms.suspendedFor' | transloco }}
                    <bdi>{{ p.suspendedReason }}</bdi>
                  </p>
                }

                @if (form()?.id === p.workspace.id) {
                  <form
                    class="flex flex-col gap-2"
                    (submit)="$event.preventDefault(); act(p, why.value)"
                  >
                    <label class="text-caption font-medium" [attr.for]="'why-' + p.workspace.id">{{
                      'admin.platforms.why.' + form()!.kind | transloco
                    }}</label>
                    <textarea
                      #why
                      [id]="'why-' + p.workspace.id"
                      rows="2"
                      class="lx-input min-h-16 py-2.5"
                      [maxLength]="max"
                    ></textarea>
                    <span class="text-tag text-muted">{{
                      'admin.platforms.whyHint' | transloco
                    }}</span>
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="submit"
                        variant="accent"
                        size="sm"
                        [loading]="busy() === p.workspace.id"
                      >
                        {{ 'admin.platforms.do.' + form()!.kind | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="open(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </div>
                  </form>
                } @else {
                  <div class="mt-auto flex flex-wrap gap-2">
                    @if (p.request?.state === 'PENDING') {
                      <button
                        appButton
                        type="button"
                        variant="ink"
                        size="sm"
                        [loading]="busy() === p.workspace.id"
                        (click)="approve(p)"
                      >
                        {{ 'admin.platforms.do.approve' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        (click)="open({ id: p.workspace.id, kind: 'reject' })"
                      >
                        {{ 'admin.platforms.do.reject' | transloco }}
                      </button>
                    }
                    @if (p.state === 'LIVE') {
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="open({ id: p.workspace.id, kind: 'suspend' })"
                      >
                        {{ 'admin.platforms.do.suspend' | transloco }}
                      </button>
                    } @else if (p.state === 'SUSPENDED') {
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        [loading]="busy() === p.workspace.id"
                        (click)="resume(p)"
                      >
                        {{ 'admin.platforms.do.resume' | transloco }}
                      </button>
                    }
                  </div>
                }
                @if (error()?.id === p.workspace.id) {
                  <p class="m-0 text-caption text-accent-text" role="alert">
                    {{ error()!.key | transloco }}
                  </p>
                }
              </div>
              <app-platform-preview
                [name]="(p.request ?? p.live)?.name ?? ''"
                [color]="p.color"
                [logoUrl]="p.logoUrl"
                [host]="p.request ? p.request.address + '.' + p.domain : (p.live?.host ?? null)"
              />
            </li>
          } @empty {
            <li class="rounded-card bg-card shadow-card">
              <app-empty-state
                icon="globe"
                [title]="'admin.platforms.empty.' + view() | transloco"
              />
            </li>
          }
        </ul>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class AdminPlatformsPage {
  private readonly api = inject(OwnPlatformApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly max = PLATFORM_REJECT_REASON_MAX;
  protected readonly view = signal<View>('pending');
  protected readonly items = signal<AdminPlatform[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly form = signal<Form | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<{ id: string; key: string } | null>(null);

  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    const waiting = this.api.waiting();
    const t = (k: string) => this.transloco.translate(`admin.platforms.view.${k}`);
    return [
      { value: 'pending', label: waiting ? `${t('pending')} (${waiting})` : t('pending') },
      { value: 'live', label: t('live') },
      { value: 'all', label: t('all') },
    ];
  });

  constructor() {
    void this.load();
    void this.api.refreshWaiting();
  }

  protected show(view: View): void {
    this.view.set(view);
    void this.load();
  }

  protected open(form: Form | null): void {
    this.form.set(form);
    this.error.set(null);
  }

  protected async load(): Promise<void> {
    const view = this.view();
    this.items.set(null);
    this.loadError.set(null);
    this.open(null);
    try {
      const list = await this.api.list(view);
      if (view === this.view()) this.items.set(list);
    } catch (e) {
      if (view === this.view()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected approve(p: AdminPlatform): void {
    void this.run(p, () => this.api.decide(p, true, ''));
  }

  protected resume(p: AdminPlatform): void {
    void this.run(p, () => this.api.suspend(p, false, ''));
  }

  protected act(p: AdminPlatform, reason: string): void {
    if (!reason.trim()) {
      this.error.set({ id: p.workspace.id, key: 'admin.platforms.whyNeeded' });
      return;
    }
    const kind = this.form()?.kind;
    void this.run(p, () =>
      kind === 'reject' ? this.api.decide(p, false, reason) : this.api.suspend(p, true, reason),
    );
  }

  private async run(p: AdminPlatform, work: () => Promise<AdminPlatform>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(p.workspace.id);
    this.error.set(null);
    try {
      const now = await work();
      this.form.set(null);
      // Answered requests leave the waiting list; elsewhere they change in place.
      this.items.update(
        (list) =>
          (this.view() === 'pending' && now.request?.state !== 'PENDING'
            ? list?.filter((x) => x.workspace.id !== now.workspace.id)
            : list?.map((x) => (x.workspace.id === now.workspace.id ? now : x))) ?? null,
      );
    } catch (e) {
      const error = toApiError(e);
      this.error.set({ id: p.workspace.id, key: error.messageKey });
      if (error.code === 'VERSION_CONFLICT') void this.load();
    } finally {
      this.busy.set(null);
    }
  }

  /** A platform's address, opened in a new tab. */
  protected siteUrl(host: string): string {
    return `${location.protocol}//${host}`;
  }
}
