import { Injectable } from '@nestjs/common';
import { ASSISTANT_CONSENT_VERSION } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { assistantFits } from '../domain/assistant-grades.js';
import { AssistantConsentRepository } from '../infrastructure/assistant-consent.repository.js';
import type { AssistantConsentRow } from '../infrastructure/family.schema.js';

export interface Leave {
  /** The student's grade is one the assistant is for. */
  gradeFits: boolean;
  /** A parent's live leave that counts: given to the words of now, for a grade that fits. */
  consent: AssistantConsentRow | null;
}

/** Whether a student may use the assistant as far as their grade and parents go (M10.4). */
@Injectable()
export class AssistantLeave {
  constructor(
    private readonly accounts: AccountDirectory,
    private readonly taxonomy: TaxonomyRepository,
    private readonly consents: AssistantConsentRepository,
  ) {}

  /** Run in the student's scope. */
  async of(tx: Tx, studentId: string): Promise<Leave> {
    const grade = await this.accounts.studentGrade(tx, studentId);
    const gradeFits = assistantFits(
      grade ? await this.taxonomy.stageOfGrade(tx, grade) : undefined,
    );
    const row = gradeFits ? await this.consents.live(tx, studentId) : undefined;
    return { gradeFits, consent: row?.wordsVersion === ASSISTANT_CONSENT_VERSION ? row : null };
  }
}
