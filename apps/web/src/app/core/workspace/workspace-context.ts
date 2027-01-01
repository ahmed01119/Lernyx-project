import { HttpClient } from '@angular/common/http';
import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import type { Permission, WorkspaceAccess, WorkspaceSummary } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../api/api-error';

const LAST_WORKSPACE_KEY = 'lx.lastWorkspace';

/**
 * The active workspace for the console under /w/:slug. Its id is sent as `X-Workspace-Id` on every
 * API call (section 9), and `access` tells the UI what to show (permissions, subscription state).
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceContext {
  private readonly http = inject(HttpClient);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly id = signal<string | null>(null);
  readonly access = signal<WorkspaceAccess | null>(null);

  /** Whether the member holds a permission. The API checks again; this only hides what would fail. */
  can(permission: Permission): boolean {
    return this.access()?.permissions.includes(permission) ?? false;
  }

  async mine(): Promise<WorkspaceSummary[]> {
    return (
      await firstValueFrom(this.http.get<{ data: WorkspaceSummary[] }>(`${API}/me/workspaces`))
    ).data;
  }

  /** Whether invitations to a team wait for the signed-in user (M4.1). */
  async hasInvitations(): Promise<boolean> {
    try {
      const res = await firstValueFrom(this.http.get<{ data: unknown[] }>(`${API}/me/invitations`));
      return res.data.length > 0;
    } catch {
      return false;
    }
  }

  /** Opens the workspace with this slug, or returns false if the user cannot use it. */
  async open(slug: string): Promise<boolean> {
    const target = (await this.mine()).find((w) => w.slug === slug && w.status === 'ACTIVE');
    if (!target) return false;
    if (this.id() === target.id && this.access()) return true;
    this.id.set(target.id);
    try {
      const res = await firstValueFrom(
        this.http.get<{ data: WorkspaceAccess }>(`${API}/workspace`),
      );
      this.access.set(res.data);
      if (this.browser) localStorage.setItem(LAST_WORKSPACE_KEY, target.slug);
      return true;
    } catch {
      this.close();
      return false;
    }
  }

  /** The workspace opened last on this browser (M5.2): where an account with several lands. */
  last(): string | null {
    return this.browser ? localStorage.getItem(LAST_WORKSPACE_KEY) : null;
  }

  close(): void {
    this.id.set(null);
    this.access.set(null);
  }
}
