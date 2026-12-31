import { HttpStatus, Injectable } from '@nestjs/common';
import { ASSISTANT_CONSENT_VERSION, type ChildAssistant } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setUserScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AiLedger } from '../../ai/application/ai-ledger.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { assistantFits } from '../domain/assistant-grades.js';
import { AssistantConsentRepository } from '../infrastructure/assistant-consent.repository.js';
import { FamilyRepository } from '../infrastructure/family.repository.js';

/**
 * A parent's leave for their child to use the assistant (M10.4a, D122): off until a linked parent
 * turns it on, and any linked parent may turn it off. It ends with the link of whoever gave it.
 */
@Injectable()
export class AssistantConsentService {
  constructor(
    private readonly database: DatabaseService,
    private readonly family: FamilyRepository,
    private readonly consents: AssistantConsentRepository,
    private readonly accounts: AccountDirectory,
    private readonly taxonomy: TaxonomyRepository,
    private readonly ledger: AiLedger,
    private readonly audit: AuditLogWriter,
  ) {}

  read(studentId: string): Promise<ChildAssistant> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) => {
      await this.checkLink(tx, studentId, userId);
      return this.of(tx, studentId, userId);
    });
  }

  set(studentId: string, on: boolean): Promise<ChildAssistant> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) => {
      await this.family.lock(tx, studentId);
      await this.checkLink(tx, studentId, userId);
      const now = await this.of(tx, studentId, userId);
      if (on) {
        if (now.on) return now;
        if (!now.available) throw new AppError('AI_UNAVAILABLE', HttpStatus.CONFLICT);
        if (!now.gradeFits) throw new AppError('ASSISTANT_GRADE', HttpStatus.CONFLICT);
        // A friend with a student's account may be linked as a parent, but cannot agree as one.
        if ((await this.accounts.studentGrade(tx, userId)) !== undefined) {
          throw new AppError('ASSISTANT_NOT_PARENT', HttpStatus.FORBIDDEN);
        }
      }
      // The other parent's leave is seen in the child's scope. Turning on replaces one that no
      // longer counts: given to older words, or before the grade changed.
      await setUserScope(tx, studentId);
      const ended = await this.consents.end(tx, studentId, userId);
      await setUserScope(tx, userId);
      if (on) {
        await this.consents.give(tx, {
          studentUserId: studentId,
          guardianUserId: userId,
          wordsVersion: ASSISTANT_CONSENT_VERSION,
        });
      }
      if (on || ended) {
        await this.audit.record(tx, {
          action: on ? 'family.assistant.on' : 'family.assistant.off',
          entityType: 'user',
          entityId: studentId,
          ...(on ? { after: { wordsVersion: ASSISTANT_CONSENT_VERSION } } : {}),
        });
      }
      return this.of(tx, studentId, userId);
    });
  }

  // Helpers

  private async checkLink(tx: Tx, studentId: string, userId: string): Promise<void> {
    if (!(await this.family.find(tx, studentId, userId))) {
      throw new AppError('CHILD_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
  }

  /** Called once the link is checked; leaves the transaction in the parent's scope. */
  private async of(tx: Tx, studentId: string, userId: string): Promise<ChildAssistant> {
    const grade = await this.accounts.studentGrade(tx, studentId);
    const gradeFits = assistantFits(
      grade ? await this.taxonomy.stageOfGrade(tx, grade) : undefined,
    );
    await setUserScope(tx, studentId);
    const row = await this.consents.live(tx, studentId);
    await setUserScope(tx, userId);
    const available = this.ledger.assistantOpen;
    const counts =
      available && gradeFits && row?.wordsVersion === ASSISTANT_CONSENT_VERSION ? row : undefined;
    return {
      available,
      gradeFits,
      on: !!counts,
      since: counts?.createdAt.toISOString() ?? null,
      mine: counts?.guardianUserId === userId,
    };
  }
}
