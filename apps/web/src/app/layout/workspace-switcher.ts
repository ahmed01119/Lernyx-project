import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Router } from '@angular/router';
import type { WorkspaceSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { WorkspaceContext } from '../core/workspace/workspace-context';
import { Icon } from '../shared/ui/icon';

/**
 * The user's name in the top bar, opening the list of their workspaces (M5.2): their own teacher
 * workspace, their center, and the centers they teach or work in, from one account (R2).
 */
@Component({
  selector: 'app-workspace-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  host: {
    class: 'relative',
    '(document:click)': 'outside($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  template: `
    <button
      type="button"
      class="flex items-center gap-2 rounded-full border-0 bg-transparent p-0 text-fg"
      [attr.aria-expanded]="open()"
      aria-haspopup="menu"
      [attr.aria-label]="'switcher.open' | transloco"
      (click)="toggle()"
      data-switcher
    >
      <span class="hidden flex-col items-end leading-tight sm:flex">
        <bdi class="max-w-[150px] truncate text-caption font-medium" [title]="fullName()">{{
          fullName()
        }}</bdi>
        @if (subtitle()) {
          <bdi class="max-w-[150px] truncate text-tag text-muted">{{ subtitle() }}</bdi>
        }
      </span>
      <span
        aria-hidden="true"
        class="flex size-9 items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
        >{{ fullName().trim().charAt(0) }}</span
      >
    </button>

    @if (open()) {
      <div
        role="menu"
        class="absolute end-0 top-11 z-30 flex w-72 flex-col gap-1 rounded-card bg-card p-2 shadow-card ring-1 ring-line"
      >
        <span class="px-2.5 pt-1.5 pb-1 text-tag text-muted">{{
          'switcher.title' | transloco
        }}</span>
        @if (workspaces() === null) {
          <span class="px-2.5 py-2 text-caption text-muted">{{
            'common.loading' | transloco
          }}</span>
        }
        @for (w of usable(); track w.id) {
          <button
            type="button"
            role="menuitem"
            class="flex items-center gap-2.5 rounded-row border-0 px-2.5 py-2 text-start text-fg"
            [class]="w.id === current() ? 'bg-row' : 'bg-transparent hover:bg-row'"
            [attr.aria-current]="w.id === current() ? 'true' : null"
            [attr.data-workspace]="w.slug"
            (click)="go(w)"
          >
            <span
              class="flex size-8 flex-none items-center justify-center rounded-full bg-ink text-on-ink"
              aria-hidden="true"
            >
              <app-icon [name]="w.type === 'CENTER' ? 'building' : 'book'" [size]="15" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col leading-tight">
              <bdi class="truncate text-caption font-medium">{{ w.name }}</bdi>
              <span class="text-tag text-muted"
                >{{ 'switcher.type.' + w.type | transloco }} ·
                {{ 'switcher.role.' + role(w) | transloco }}</span
              >
            </span>
            @if (w.id === current()) {
              <app-icon name="check" [size]="15" />
            }
          </button>
        }
        <span class="my-1 h-px bg-line"></span>
        <button
          type="button"
          role="menuitem"
          class="flex items-center gap-2.5 rounded-row border-0 bg-transparent px-2.5 py-2 text-start text-caption text-fg hover:bg-row"
          (click)="account()"
        >
          <app-icon name="user" [size]="15" />{{ 'nav.account' | transloco }}
        </button>
      </div>
    }
  `,
})
export class WorkspaceSwitcher {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly context = inject(WorkspaceContext);
  private readonly document = inject(DOCUMENT);

  readonly fullName = input.required<string>();
  /** Shown under the name: the area or the open workspace. */
  readonly subtitle = input('');
  /** Where "my account" goes in this area. */
  readonly accountLink = input('/learn/account');

  protected readonly open = signal(false);
  protected readonly workspaces = signal<WorkspaceSummary[] | null>(null);
  protected readonly current = computed(() => this.context.id());
  protected readonly usable = computed(() =>
    (this.workspaces() ?? []).filter((w) => w.status === 'ACTIVE'),
  );

  protected async toggle(): Promise<void> {
    this.open.update((o) => !o);
    if (this.open()) {
      // Asked again on each opening: an invitation may have been accepted meanwhile.
      this.workspaces.set(await this.context.mine().catch(() => []));
    }
  }

  protected role(w: WorkspaceSummary): string {
    if (w.isOwner) return 'owner';
    return w.isTeacher ? 'teacher' : 'staff';
  }

  protected outside(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  protected go(w: WorkspaceSummary): void {
    this.open.set(false);
    if (w.id === this.current()) return;
    // A fresh load: every page and count of the other workspace starts clean.
    this.document.location.assign(`/w/${encodeURIComponent(w.slug)}`);
  }

  protected async account(): Promise<void> {
    this.open.set(false);
    await this.router.navigateByUrl(this.accountLink());
  }
}
