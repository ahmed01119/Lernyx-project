import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import type { MyParents, ParentCode } from '@edu/shared';
import { FAMILY_LIMITS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FamilyApi } from './family.api';

/**
 * The student's parents, on the account page (M6.1): who follows them, a code to give a parent,
 * and ending it. A code is shown once, when it is made.
 */
@Component({
  selector: 'app-my-parents',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Alert, Button, Icon, ErrorState, SkeletonRows],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col">
      <h2 class="m-0 text-heading font-semibold">{{ 'family.parents.title' | transloco }}</h2>
      <span class="text-caption text-muted">{{ 'family.parents.subtitle' | transloco }}</span>
    </div>
    @if (error(); as e) {
      <app-alert>{{ e | transloco }}</app-alert>
    }
    @if (loadError(); as e) {
      <app-error-state [messageKey]="e" (retry)="load()" />
    } @else if (mine(); as m) {
      @for (p of m.parents; track p.id) {
        <div class="flex flex-wrap items-center gap-3 rounded-row bg-row px-3.5 py-3">
          <span class="flex size-9 flex-none items-center justify-center rounded-full bg-card">
            <app-icon name="user" [size]="16" />
          </span>
          <span class="flex min-w-0 flex-[1_1_160px] flex-col leading-snug">
            <span class="truncate font-medium"
              ><bdi>{{ p.name }}</bdi></span
            >
            <span class="num text-caption text-muted">{{
              'family.since' | transloco: { date: (p.since | lxDate) }
            }}</span>
          </span>
          @if (removing() === p.id) {
            <span class="flex items-center gap-2">
              <button
                appButton
                type="button"
                size="sm"
                variant="ink"
                [loading]="busy()"
                (click)="remove(p.id)"
              >
                {{ 'family.parents.confirm' | transloco }}
              </button>
              <button
                appButton
                type="button"
                size="sm"
                variant="ghost"
                (click)="removing.set(null)"
              >
                {{ 'common.cancel' | transloco }}
              </button>
            </span>
          } @else {
            <button
              appButton
              type="button"
              size="sm"
              variant="outline"
              (click)="removing.set(p.id)"
            >
              {{ 'family.parents.remove' | transloco }}
            </button>
          }
        </div>
      }
      @if (code(); as c) {
        <div role="status" class="flex flex-col items-center gap-2 rounded-row bg-row p-4">
          <strong dir="ltr" class="num text-title font-semibold tracking-[0.12em] select-all">{{
            c.code
          }}</strong>
          <span class="num text-center text-caption text-muted">{{
            'family.parents.codeUntil' | transloco: { date: (c.expiresAt | lxDate: exact) }
          }}</span>
          <button appButton type="button" size="sm" variant="outline" (click)="copy(c.code)">
            <app-icon [name]="copied() ? 'check' : 'copy'" [size]="15" />
            {{ (copied() ? 'family.parents.copied' : 'family.parents.copy') | transloco }}
          </button>
        </div>
      } @else if (m.codeExpiresAt) {
        <p class="num m-0 text-caption text-muted">
          {{
            'family.parents.codeWaiting' | transloco: { date: (m.codeExpiresAt | lxDate: exact) }
          }}
        </p>
      }
      @if (m.parents.length < max) {
        <button
          appButton
          type="button"
          size="sm"
          variant="ink"
          class="self-start"
          [loading]="making()"
          (click)="makeCode()"
        >
          {{
            (code() || m.codeExpiresAt ? 'family.parents.newCode' : 'family.parents.makeCode')
              | transloco
          }}
        </button>
      }
    } @else {
      <app-skeleton-rows [rows]="2" />
    }
  `,
})
export class MyParentsSection implements OnInit {
  private readonly api = inject(FamilyApi);
  protected readonly max = FAMILY_LIMITS.parents;
  protected readonly exact = { dateStyle: 'medium', timeStyle: 'short' } as const;

  protected readonly mine = signal<MyParents | null>(null);
  protected readonly code = signal<ParentCode | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly making = signal(false);
  protected readonly busy = signal(false);
  protected readonly copied = signal(false);
  /** The parent whose removal waits for a yes. */
  protected readonly removing = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.mine.set(await this.api.parents());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async makeCode(): Promise<void> {
    this.error.set(null);
    this.making.set(true);
    try {
      this.code.set(await this.api.makeCode());
      this.copied.set(false);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.making.set(false);
    }
  }

  protected async copy(code: string): Promise<void> {
    // Refused by some browsers: the code can still be selected.
    await navigator.clipboard.writeText(code).then(
      () => this.copied.set(true),
      () => undefined,
    );
  }

  protected async remove(id: string): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      await this.api.removeParent(id);
      this.removing.set(null);
      await this.load();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
