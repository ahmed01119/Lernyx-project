import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type BranchDetail,
  type BranchList,
  type branchSchema,
  type BranchSummary,
  CENTER_LIMITS,
  type Governorate,
  type Room,
  type roomSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation, violatedConstraint } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { actingMember, type ActingMember } from '../../workspaces/application/acting-member.js';
import { type BranchWithRooms, BranchRepository } from '../infrastructure/branch.repository.js';
import type { RoomRow } from '../infrastructure/centers.schema.js';

type BranchInput = z.output<typeof branchSchema>;
type RoomInput = z.output<typeof roomSchema>;

const branchMissing = () => new AppError('BRANCH_NOT_FOUND', HttpStatus.NOT_FOUND);
const roomMissing = () => new AppError('ROOM_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * A center's branches and their rooms (M5.1, D96). Any member of the center reads them; holders
 * of `centers.branch.manage` change them (the controller checks). Nothing is deleted: branches
 * and rooms are archived, and an archived branch does not count against the plan's limit.
 */
@Injectable()
export class BranchesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BranchRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(archived: boolean): Promise<BranchList> {
    const member = center();
    return this.database.transaction(async (tx) => ({
      branches: (await this.repo.list(tx, member.workspaceId, archived)).map(summary),
      usage: await this.usage(tx, member.workspaceId),
    }));
  }

  async detail(id: string): Promise<BranchDetail> {
    const member = center();
    return this.database.transaction((tx) => this.detailIn(tx, member.workspaceId, id));
  }

  async create(input: BranchInput): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      await this.repo.lockWorkspace(tx, member.workspaceId);
      await this.assertBranchSlot(tx, member.workspaceId);
      const row = await this.repo.insert(tx, member.workspaceId, fields(input));
      await this.record(tx, 'centers.branch.create', row.id, { name: row.name });
      return this.detailIn(tx, member.workspaceId, row.id);
    });
  }

  async update(id: string, input: BranchInput): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      const before = await this.repo.find(tx, member.workspaceId, id);
      if (!before) throw branchMissing();
      await this.repo.update(tx, member.workspaceId, id, fields(input));
      await this.record(tx, 'centers.branch.update', id, { name: input.name }, before.name);
      return this.detailIn(tx, member.workspaceId, id);
    });
  }

  /** Archives or brings back a branch; bringing it back needs room in the plan. */
  async setArchived(id: string, archived: boolean): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      await this.repo.lockWorkspace(tx, member.workspaceId);
      const branch = await this.repo.find(tx, member.workspaceId, id);
      if (!branch) throw branchMissing();
      if (!!branch.archivedAt === archived) return this.detailIn(tx, member.workspaceId, id);
      if (!archived) await this.assertBranchSlot(tx, member.workspaceId);
      await this.repo.update(tx, member.workspaceId, id, {
        archivedAt: archived ? new Date() : null,
      });
      await this.record(tx, archived ? 'centers.branch.archive' : 'centers.branch.restore', id, {
        name: branch.name,
      });
      return this.detailIn(tx, member.workspaceId, id);
    });
  }

  async addRoom(branchId: string, input: RoomInput): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      const branch = await this.repo.find(tx, member.workspaceId, branchId);
      if (!branch) throw branchMissing();
      if (branch.archivedAt) throw new AppError('BRANCH_ARCHIVED', HttpStatus.CONFLICT);
      if (
        (await this.repo.countRooms(tx, member.workspaceId, branchId)) >=
        CENTER_LIMITS.roomsPerBranch
      ) {
        throw new AppError('ROOM_LIMIT', HttpStatus.CONFLICT, {
          extensions: { limit: CENTER_LIMITS.roomsPerBranch },
        });
      }
      const room = await this.repo.insertRoom(tx, {
        workspaceId: member.workspaceId,
        branchId,
        name: input.name,
        seats: input.seats,
      });
      await this.record(tx, 'centers.room.create', room.id, {
        branch: branch.name,
        name: room.name,
        seats: room.seats,
      });
      return this.detailIn(tx, member.workspaceId, branchId);
    });
  }

  async updateRoom(id: string, input: RoomInput): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      const before = await this.repo.findRoom(tx, member.workspaceId, id);
      if (!before) throw roomMissing();
      await this.repo.updateRoom(tx, member.workspaceId, id, input);
      await this.audit.record(tx, {
        action: 'centers.room.update',
        entityType: 'room',
        entityId: id,
        before: { name: before.name, seats: before.seats },
        after: { name: input.name, seats: input.seats },
      });
      return this.detailIn(tx, member.workspaceId, before.branchId);
    });
  }

  async setRoomArchived(id: string, archived: boolean): Promise<BranchDetail> {
    const member = center();
    return this.write(async (tx) => {
      const room = await this.repo.findRoom(tx, member.workspaceId, id);
      if (!room) throw roomMissing();
      if (!!room.archivedAt !== archived) {
        if (!archived) {
          const branch = await this.repo.find(tx, member.workspaceId, room.branchId);
          if (branch?.archivedAt) throw new AppError('BRANCH_ARCHIVED', HttpStatus.CONFLICT);
        }
        await this.repo.updateRoom(tx, member.workspaceId, id, {
          archivedAt: archived ? new Date() : null,
        });
        await this.audit.record(tx, {
          action: archived ? 'centers.room.archive' : 'centers.room.restore',
          entityType: 'room',
          entityId: id,
          after: { name: room.name },
        });
      }
      return this.detailIn(tx, member.workspaceId, room.branchId);
    });
  }

  // ---- Helpers ----

  /** Runs a change; a name already used by an open branch or room answers in its field. */
  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.database.transaction(fn);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const room = violatedConstraint(error) === 'rooms_name_unique';
        throw new AppError(room ? 'ROOM_NAME_TAKEN' : 'BRANCH_NAME_TAKEN', HttpStatus.CONFLICT, {
          errors: [{ field: 'name', code: 'TAKEN' }],
        });
      }
      throw error;
    }
  }

  private async usage(tx: Tx, workspaceId: string): Promise<BranchList['usage']> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    return { used: await this.repo.countOpen(tx, workspaceId), limit: plan.limits.maxBranches };
  }

  /** Throws PLAN_LIMIT_REACHED when the plan has no room for another open branch. */
  private async assertBranchSlot(tx: Tx, workspaceId: string): Promise<void> {
    const { used, limit } = await this.usage(tx, workspaceId);
    if (used >= limit) {
      throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
        extensions: { resource: 'branches', used, limit },
      });
    }
  }

  private async detailIn(tx: Tx, workspaceId: string, id: string): Promise<BranchDetail> {
    const branch = await this.repo.find(tx, workspaceId, id);
    if (!branch) throw branchMissing();
    const roomList = (await this.repo.listRooms(tx, workspaceId, id)).map(room);
    const open = roomList.filter((r) => !r.archivedAt);
    return {
      ...summary({
        branch,
        rooms: open.length,
        seats: open.reduce((total, r) => total + r.seats, 0),
      }),
      roomList,
    };
  }

  private record(
    tx: Tx,
    action: string,
    entityId: string,
    after: Record<string, unknown>,
    beforeName?: string,
  ): Promise<void> {
    return this.audit.record(tx, {
      action,
      entityType: 'branch',
      entityId,
      ...(beforeName ? { before: { name: beforeName } } : {}),
      after,
    });
  }
}

/** The acting member, in a center: branches mean nothing in a teacher's workspace. */
function center(): ActingMember {
  const member = actingMember();
  if (member.workspaceType !== 'CENTER') throw new AppError('CENTER_ONLY', HttpStatus.FORBIDDEN);
  return member;
}

function fields(input: BranchInput) {
  return {
    name: input.name,
    governorate: input.governorate,
    area: input.area ?? null,
    address: input.address ?? null,
    phone: input.phone ?? null,
    mapUrl: input.mapUrl ?? null,
  };
}

function summary({ branch, rooms, seats }: BranchWithRooms): BranchSummary {
  return {
    id: branch.id,
    name: branch.name,
    governorate: branch.governorate as Governorate,
    area: branch.area,
    address: branch.address,
    phone: branch.phone,
    mapUrl: branch.mapUrl,
    archivedAt: branch.archivedAt?.toISOString() ?? null,
    rooms,
    seats,
  };
}

function room(row: RoomRow): Room {
  return {
    id: row.id,
    branchId: row.branchId,
    name: row.name,
    seats: row.seats,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}
