import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { InvitationSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { MyInvitationsApi } from './team.api';

/**
 * Invitations to join a team (M4.1), /invitations: the address the invitation email links to.
 * They reach the account whose verified email they were sent to (D66).
 */
@Component({
  selector: 'app-invitations-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'team.mine.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">
          @if (email(); as e) {
            {{ 'team.mine.subtitle' | transloco }} <bdi dir="ltr">{{ e }}</bdi>
          } @else {
            {{ 'team.mine.noEmail' | transloco }}
          }
        </p>
      </div>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (items(); as list) {
        @for (i of list; track i.id) {
          <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
            <div class="flex items-start gap-3">
              <span
                class="flex size-11 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink"
              >
                <app-icon name="users" [size]="20" />
              </span>
              <div class="flex flex-col gap-0.5">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'team.mine.join' | transloco: { name: i.workspace.name } }}
                </h2>
                <span class="num text-caption text-muted">{{
                  'team.invitations.until' | transloco: { date: (i.expiresAt | lxDate) }
                }}</span>
              </div>
            </div>
            <p class="m-0 text-caption text-muted">{{ 'team.mine.what' | transloco }}</p>
            @if (errors()[i.id]; as e) {
              <app-alert>{{ e | transloco }}</app-alert>
            }
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="button"
                variant="accent"
                [loading]="busy() === i.id"
                [disabled]="!!busy()"
                (click)="accept(i)"
              >
                {{ 'team.mine.accept' | transloco }}
              </button>
              <button
                appButton
                type="button"
                variant="ghost"
                [loading]="busy() === 'decline:' + i.id"
                [disabled]="!!busy()"
                (click)="decline(i)"
              >
                {{ 'team.mine.decline' | transloco }}
              </button>
            </div>
          </section>
        } @empty {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="inbox"
              [title]="'team.mine.emptyTitle' | transloco"
              [body]="'team.mine.emptyBody' | transloco"
            >
              <a appButton variant="outline" size="sm" routerLink="/account">{{
                'nav.account' | transloco
              }}</a>
            </app-empty-state>
          </section>
        }
        <a routerLink="/" class="self-center text-caption text-muted hover:text-fg">{{
          'team.mine.later' | transloco
        }}</a>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      }
    </div>
  `,
})
export class InvitationsPage {
  private readonly api = inject(MyInvitationsApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly items = signal<InvitationSummary[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});

  protected readonly email = computed(() => {
    const user = this.auth.user();
    return user?.emailVerified ? user.email : null;
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.items.set(await this.api.list());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async accept(i: InvitationSummary): Promise<void> {
    this.busy.set(i.id);
    this.setError(i.id, null);
    try {
      const workspace = await this.api.accept(i.id);
      await this.router.navigate(['/w', workspace.slug]);
    } catch (e) {
      this.setError(i.id, toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async decline(i: InvitationSummary): Promise<void> {
    this.busy.set(`decline:${i.id}`);
    this.setError(i.id, null);
    try {
      await this.api.decline(i.id);
      this.items.update((list) => list?.filter((x) => x.id !== i.id) ?? null);
    } catch (e) {
      this.setError(i.id, toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  private setError(id: string, key: string | null): void {
    this.errors.update((all) => {
      const next = { ...all };
      if (key) next[id] = key;
      else delete next[id];
      return next;
    });
  }
}
