import type { Permission } from '@edu/shared';
import { requestContext } from '../../../common/request-context/request-context.js';

/** The member performing a workspace request, as established by WorkspaceGuard. */
export interface ActingMember {
  userId: string;
  workspaceId: string;
  memberId: string;
  permissions: readonly Permission[];
  workspaceType: 'TEACHER' | 'CENTER';
  /** A center's teacher (M5.2): works on the courses linked to them only. */
  isTeacher: boolean;
}

export function actingMember(): ActingMember {
  const context = requestContext.get();
  if (!context?.userId || !context.workspaceId || !context.memberId || !context.permissions) {
    // Programming error: the handler is missing @WorkspaceRoute().
    throw new Error('actingMember() called outside a workspace route');
  }
  return {
    userId: context.userId,
    workspaceId: context.workspaceId,
    memberId: context.memberId,
    permissions: context.permissions as readonly Permission[],
    workspaceType: context.workspaceType ?? 'TEACHER',
    isTeacher: context.isTeacher ?? false,
  };
}

export function currentUserId(): string {
  const userId = requestContext.get()?.userId;
  if (!userId) throw new Error('currentUserId() called outside an authenticated request');
  return userId;
}
