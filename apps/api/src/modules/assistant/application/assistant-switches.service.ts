import { HttpStatus, Injectable } from '@nestjs/common';
import type { AssistantState, StudentAssistantState } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AiLedger } from '../../ai/application/ai-ledger.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { AssistantRepository } from '../infrastructure/assistant.repository.js';

/**
 * The owner's switches for the student's assistant (M10.4a, D122): for the workspace, and to stop
 * it for one student. Neither is enough alone: a parent has to allow it too (family module).
 */
@Injectable()
export class AssistantSwitchesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AssistantRepository,
    private readonly access: AccessLookup,
    private readonly ledger: AiLedger,
    private readonly audit: AuditLogWriter,
  ) {}

  state(): Promise<AssistantState> {
    return this.database.transaction((tx) => this.of(tx));
  }

  async turn(enabled: boolean): Promise<void> {
    const { workspaceId, userId } = ownerOnly();
    if (enabled && !this.ledger.assistantOpen) {
      throw new AppError('AI_UNAVAILABLE', HttpStatus.CONFLICT);
    }
    await this.database.transaction(async (tx) => {
      if ((await this.ledger.isOn(tx, workspaceId, 'ASSISTANT')) === enabled) return;
      await this.ledger.turn(tx, workspaceId, 'ASSISTANT', enabled, userId);
      await this.audit.record(tx, {
        action: enabled ? 'assistant.on' : 'assistant.off',
        entityType: 'workspace',
        entityId: workspaceId,
      });
    });
  }

  ofStudent(studentId: string): Promise<StudentAssistantState> {
    return this.database.transaction(async (tx) => {
      await this.checkStudent(tx, studentId);
      const { workspaceId } = actingMember();
      return {
        ...(await this.of(tx)),
        stopped: await this.repo.isStopped(tx, workspaceId, studentId),
      };
    });
  }

  async stop(studentId: string, stopped: boolean): Promise<void> {
    const { workspaceId, userId } = ownerOnly();
    await this.database.transaction(async (tx) => {
      await this.checkStudent(tx, studentId);
      const changed = stopped
        ? await this.repo.stop(tx, { workspaceId, studentUserId: studentId, byUserId: userId })
        : await this.repo.giveBack(tx, workspaceId, studentId);
      if (!changed) return;
      await this.audit.record(tx, {
        action: stopped ? 'assistant.student.stop' : 'assistant.student.allow',
        entityType: 'student',
        entityId: studentId,
      });
    });
  }

  // Helpers

  private async of(tx: Tx): Promise<AssistantState> {
    const available = this.ledger.assistantOpen;
    const { workspaceId } = actingMember();
    return {
      available,
      enabled: available && (await this.ledger.isOn(tx, workspaceId, 'ASSISTANT')),
    };
  }

  /** 404 for someone never given anything by this teacher. */
  private async checkStudent(tx: Tx, studentId: string): Promise<void> {
    if ((await this.access.studentGrants(tx, studentId)).length === 0) {
      throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
  }
}

/** The owner alone decides who talks to AI in their name. */
function ownerOnly() {
  const member = actingMember();
  if (!member.permissions.includes('ownership.transfer')) {
    throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
  }
  return member;
}
