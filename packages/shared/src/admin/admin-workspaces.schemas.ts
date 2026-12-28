import { z } from 'zod';
import type { Governorate } from '../centers/governorates.js';
import type { WorkspaceStatus } from '../workspaces/workspace.schemas.js';

// Super Admin: teacher applications and workspaces (M0.5, D23, D65).

export const adminWorkspaceQuerySchema = z.object({
  status: z.enum(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
  type: z.enum(['TEACHER', 'CENTER']).optional(),
  // Name, slug or owner email; case-insensitive contains.
  q: z.string().trim().max(100).optional(),
  cursor: z.uuid('INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const reviewReasonSchema = z.object({
  reason: z.string().trim().min(3, 'TOO_SHORT').max(500, 'TOO_LONG'),
});

export interface AdminWorkspaceSummary {
  id: string;
  type: 'TEACHER' | 'CENTER';
  name: string;
  slug: string;
  status: WorkspaceStatus;
  owner: { id: string; fullName: string; email: string | null; phone: string | null };
  contactPhone: string | null;
  /** Centers give one with their application (M5.1). */
  governorate: Governorate | null;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminWorkspaceDetail extends AdminWorkspaceSummary {
  staffCount: number;
  studentCount: number;
  /** Branches not archived; always 0 for a teacher (M5.1). */
  branchCount: number;
  /** Active teachers of a center; always 0 for a teacher's workspace (M5.2). */
  teacherCount: number;
}

export const adminAuditQuerySchema = z.object({
  workspaceId: z.uuid('INVALID').optional(),
  actorUserId: z.uuid('INVALID').optional(),
  // Action prefix, e.g. `workspace.` or `admin.`.
  action: z
    .string()
    .trim()
    .max(100)
    .regex(/^[a-z0-9_.]+$/, 'INVALID')
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface AdminAuditEntry {
  id: string;
  occurredAt: string;
  workspaceId: string | null;
  actorType: 'USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
}

export interface AdminDashboard {
  users: { total: number; students: number; newLast7Days: number };
  workspaces: Record<WorkspaceStatus, number>;
  staffMembers: number;
}
