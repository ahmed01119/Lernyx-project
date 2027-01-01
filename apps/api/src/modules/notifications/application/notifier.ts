import { Inject, Injectable } from '@nestjs/common';
import type { NotificationKind, NotificationParams, Permission } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { NotificationRepository } from '../infrastructure/notification.repository.js';
import { TEAM_DIRECTORY, type TeamDirectory } from './team-directory.port.js';

export interface Notice {
  kind: NotificationKind;
  params?: NotificationParams;
  /** A path in the web app; `{slug}` stands for the workspace's address. */
  link?: string;
  /** Folds like ones together while unread, e.g. `receipts`. Made unique per workspace. */
  groupKey?: string;
  /** Sent once ever per user, e.g. `ending:<grant>:<day>`. */
  dedupeKey?: string;
  /** How much a folded one adds (default 1). */
  count?: number;
}

/**
 * Writes in-app notifications (M4.2, D91) inside the caller's transaction, so a notification is
 * kept exactly when the change it tells about is. Other modules call it; it reads nothing of theirs.
 */
@Injectable()
export class Notifier {
  constructor(
    private readonly repo: NotificationRepository,
    @Inject(TEAM_DIRECTORY) private readonly team: TeamDirectory,
  ) {}

  /** To these people, from a workspace (its name is added as `workspace`), or from the platform. */
  async notify(
    tx: Tx,
    userIds: string[],
    workspaceId: string | null,
    notice: Notice,
  ): Promise<void> {
    if (userIds.length === 0) return;
    const place = workspaceId ? await this.team.workspace(tx, workspaceId) : undefined;
    await this.repo.insert(tx, userIds, {
      workspaceId,
      kind: notice.kind,
      params: { ...(place ? { workspace: place.name } : {}), ...notice.params },
      link: notice.link ? notice.link.replaceAll('{slug}', place?.slug ?? '') : null,
      groupKey: notice.groupKey && `${workspaceId ?? 'platform'}:${notice.groupKey}`,
      dedupeKey: notice.dedupeKey,
      count: notice.count,
    });
  }

  /** To the scoped workspace's members holding `permission`, except the one who acted. */
  async notifyTeam(
    tx: Tx,
    workspaceId: string,
    permission: Permission,
    notice: Notice,
    exceptUserId?: string,
  ): Promise<void> {
    const users = await this.team.usersWithPermission(tx, permission);
    await this.notify(
      tx,
      users.filter((u) => u !== exceptUserId),
      workspaceId,
      notice,
    );
  }
}
