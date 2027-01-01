import { z } from 'zod';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import { slugSchema, type WorkspaceSummary } from '../workspaces/workspace.schemas.js';
import { GOVERNORATE_CODES, type Governorate } from './governorates.js';

// Contracts of centers, branches and rooms (M5.1, D96).

export const CENTER_LIMITS = {
  /** Rooms in one branch, archived ones included. */
  roomsPerBranch: 50,
  maxSeats: 500,
} as const;

const phoneSchema = z
  .string('REQUIRED')
  .max(30)
  .transform((value, ctx) => {
    const phone = normalizeEgyptianMobile(value);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
      return z.NEVER;
    }
    return phone;
  });

const governorateSchema = z.enum(GOVERNORATE_CODES, 'INVALID');

/** An empty field from a form means "not given". */
const blankIsMissing = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    schema.optional(),
  );

const optionalText = (max: number) => blankIsMissing(z.string().trim().max(max, 'TOO_LONG'));

/** A center's application (M5.1): reviewed by the platform team like a teacher's (D65). */
export const centerApplicationSchema = z.object({
  workspaceName: z.string().trim().min(3, 'TOO_SHORT').max(80, 'TOO_LONG'),
  slug: slugSchema,
  // A center is reached by phone; the number is required.
  phone: phoneSchema,
  governorate: governorateSchema,
});
export type CenterApplicationRequest = z.input<typeof centerApplicationSchema>;

export const branchSchema = z.object({
  name: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG'),
  governorate: governorateSchema,
  area: optionalText(60),
  address: optionalText(200),
  phone: blankIsMissing(phoneSchema),
  mapUrl: blankIsMissing(z.url({ protocol: /^https?$/, error: 'INVALID' }).max(500, 'TOO_LONG')),
});
export type BranchRequest = z.input<typeof branchSchema>;

export const roomSchema = z.object({
  name: z.string().trim().min(1, 'REQUIRED').max(40, 'TOO_LONG'),
  seats: z.number().int('INVALID').min(1, 'INVALID').max(CENTER_LIMITS.maxSeats, 'INVALID'),
});
export type RoomRequest = z.input<typeof roomSchema>;

export const branchListQuerySchema = z.object({
  archived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
});

// ---- Responses ----

export interface CenterApplication {
  workspace: WorkspaceSummary;
  contactPhone: string | null;
  governorate: Governorate | null;
  submittedAt: string;
  reviewedAt: string | null;
}

export interface Room {
  id: string;
  branchId: string;
  name: string;
  seats: number;
  archivedAt: string | null;
}

export interface BranchSummary {
  id: string;
  name: string;
  governorate: Governorate;
  area: string | null;
  address: string | null;
  phone: string | null;
  mapUrl: string | null;
  archivedAt: string | null;
  /** Rooms not archived, and their seats. */
  rooms: number;
  seats: number;
}

export interface BranchList {
  branches: BranchSummary[];
  /** Branches not archived, against the plan's limit (archived ones do not count). */
  usage: { used: number; limit: number };
}

export interface BranchDetail extends BranchSummary {
  roomList: Room[];
}
