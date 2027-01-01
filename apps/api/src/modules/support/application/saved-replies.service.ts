import { HttpStatus, Injectable } from '@nestjs/common';
import { SAVED_REPLY_LIMITS, type SavedReply, type SavedReplyInput } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import type { CannedResponseRow } from '../infrastructure/support.schema.js';
import { SavedReplyRepository } from '../infrastructure/saved-reply.repository.js';

/**
 * The team's saved replies (M4.3b-2, D93). Everyone who answers reads them; the teacher and
 * holders of `support.ticket.assign` add, change and delete them (the controller checks).
 */
@Injectable()
export class SavedRepliesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: SavedReplyRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(): Promise<SavedReply[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      (await this.repo.list(tx, workspaceId)).map(view),
    );
  }

  async create(input: SavedReplyInput): Promise<SavedReply> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      await this.repo.lockWorkspace(tx, member.workspaceId);
      if ((await this.repo.count(tx, member.workspaceId)) >= SAVED_REPLY_LIMITS.perWorkspace) {
        throw new AppError('SAVED_REPLY_LIMIT', HttpStatus.CONFLICT, {
          extensions: { limit: SAVED_REPLY_LIMITS.perWorkspace },
        });
      }
      const row = await this.repo.insert(tx, {
        workspaceId: member.workspaceId,
        ...input,
        userId: member.userId,
      });
      await this.record(tx, 'support.saved_reply.save', row.id, { title: row.title });
      return view(row);
    });
  }

  async update(id: string, input: SavedReplyInput): Promise<SavedReply> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.repo.update(tx, member.workspaceId, id, {
        ...input,
        userId: member.userId,
      });
      if (!row) throw new AppError('SAVED_REPLY_NOT_FOUND', HttpStatus.NOT_FOUND);
      await this.record(tx, 'support.saved_reply.save', row.id, { title: row.title });
      return view(row);
    });
  }

  async remove(id: string): Promise<void> {
    const member = actingMember();
    await this.database.transaction(async (tx) => {
      if (!(await this.repo.remove(tx, member.workspaceId, id))) {
        throw new AppError('SAVED_REPLY_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.record(tx, 'support.saved_reply.delete', id);
    });
  }

  private record(
    tx: Tx,
    action: string,
    entityId: string,
    after?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'saved_reply', entityId, after });
  }
}

function view(row: CannedResponseRow): SavedReply {
  return { id: row.id, title: row.title, body: row.body, updatedAt: row.updatedAt.toISOString() };
}
