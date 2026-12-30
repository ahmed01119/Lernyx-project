import { SetMetadata, UseGuards } from '@nestjs/common';
import type { Permission } from '@edu/shared';
import {
  ANY_PERMISSION,
  REQUIRED_PERMISSIONS,
  REQUIRES_ACTIVE_PLAN,
  WorkspaceGuard,
} from './workspace.guard.js';

/**
 * Marks a controller as acting inside the workspace named by the `X-Workspace-Id` header: the
 * caller must be an active member of an approved workspace (D65). Controller guards run after
 * the global AuthGuard, so the user is already known.
 */
export const WorkspaceRoute = () => UseGuards(WorkspaceGuard);

/** The member must hold every listed permission (owners hold all of them). */
export const RequirePermission = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** The member must hold one of the listed permissions. */
export const RequireAnyPermission = (...permissions: Permission[]) =>
  SetMetadata(ANY_PERMISSION, permissions);

/** Blocked once the subscription is past its grace period (D26): adding and selling. */
export const RequireActivePlan = () => SetMetadata(REQUIRES_ACTIVE_PLAN, true);
