import { createHmac, randomInt } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  CODE_ALPHABET,
  type FamilyPerson,
  FAMILY_LIMITS,
  formatCode,
  type MyParents,
  type ParentCode,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setUserScope, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { AssistantConsentRepository } from '../infrastructure/assistant-consent.repository.js';
import { FamilyRepository } from '../infrastructure/family.repository.js';
import type { StudentGuardianRow } from '../infrastructure/family.schema.js';

const WRONG_CODES: RateLimit = {
  name: 'parent-code',
  limit: FAMILY_LIMITS.tries,
  windowSeconds: FAMILY_LIMITS.triesWindowMinutes * 60,
  code: 'CODE_TRIES_EXCEEDED',
};

/**
 * Parents and children (M6.1, D107). The student agrees by giving a parent their code, so nobody
 * is followed without knowing: linking and ending are told to the other side and audited.
 */
@Injectable()
export class FamilyService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FamilyRepository,
    private readonly consents: AssistantConsentRepository,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ---- The student's side

  async parents(): Promise<MyParents> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) => {
      const links = await this.repo.parentsOf(tx, userId);
      const expiresAt = await this.repo.codeExpiry(tx, userId);
      return {
        parents: await this.people(tx, links, 'guardianUserId'),
        codeExpiresAt: expiresAt?.toISOString() ?? null,
      };
    });
  }

  /** A new code; the one before it stops working. */
  async makeCode(): Promise<ParentCode> {
    const userId = currentUserId();
    let code = '';
    for (let i = 0; i < FAMILY_LIMITS.codeLength; i++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    const expiresAt = new Date(Date.now() + FAMILY_LIMITS.codeHours * 3_600_000);
    await this.database.transaction(async (tx) => {
      if ((await this.accounts.studentGrade(tx, userId)) === undefined) {
        throw new AppError('STUDENT_ACCOUNT_REQUIRED', HttpStatus.FORBIDDEN);
      }
      if ((await this.repo.parentsOf(tx, userId)).length >= FAMILY_LIMITS.parents) {
        throw limit('PARENT_LIMIT', FAMILY_LIMITS.parents);
      }
      await this.repo.saveCode(tx, userId, this.hash(code), expiresAt);
    });
    return { code: formatCode(code), expiresAt: expiresAt.toISOString() };
  }

  async removeParent(parentId: string): Promise<void> {
    await this.end(currentUserId(), parentId, parentId, '/family');
  }

  // ---- The parent's side

  async children(): Promise<FamilyPerson[]> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) =>
      this.people(tx, await this.repo.childrenOf(tx, userId), 'studentUserId'),
    );
  }

  /** The child, for someone who follows them now; 404 for everyone else. */
  async child(studentId: string): Promise<FamilyPerson> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) => {
      const link = await this.repo.find(tx, studentId, userId);
      const [child] = link ? await this.people(tx, [link], 'studentUserId') : [];
      if (!child) throw childNotFound();
      return child;
    });
  }

  /** Uses a child's code. A code refused for another reason than being wrong stays usable. */
  async addChild(code: string): Promise<FamilyPerson> {
    const userId = currentUserId();
    // Counted before trying, so tries at the same time cannot pass the limit together.
    await this.limiter.hit(WRONG_CODES, userId);
    let wrong = false;
    try {
      return await this.database.transaction(async (tx) => {
        const studentId = await this.repo.studentOfCode(tx, this.hash(code));
        const student = studentId && (await this.accounts.find(tx, studentId));
        if (!student) {
          wrong = true;
          throw new AppError('PARENT_CODE_NOT_FOUND', HttpStatus.NOT_FOUND);
        }
        if (student.id === userId) throw new AppError('PARENT_CODE_OWN', HttpStatus.CONFLICT);
        const parent = (await this.accounts.find(tx, userId))!;

        await this.repo.lock(tx, userId);
        if (await this.repo.find(tx, student.id, userId)) {
          throw new AppError('CHILD_ALREADY_ADDED', HttpStatus.CONFLICT);
        }
        if ((await this.repo.childrenOf(tx, userId)).length >= FAMILY_LIMITS.children) {
          throw limit('CHILD_LIMIT', FAMILY_LIMITS.children);
        }
        await this.accounts.becomeParent(tx, userId);
        await this.audit.record(tx, {
          action: 'family.link',
          entityType: 'user',
          entityId: student.id,
        });

        // The student's other parents and their notifications are theirs: seen in their scope.
        await setUserScope(tx, student.id);
        // The code's row, locked above, already keeps a second parent waiting here.
        if ((await this.repo.parentsOf(tx, student.id)).length >= FAMILY_LIMITS.parents) {
          throw limit('PARENT_LIMIT', FAMILY_LIMITS.parents);
        }
        const link = await this.repo.link(tx, student.id, userId);
        await this.repo.deleteCode(tx, student.id);
        await this.notifier.notify(tx, [student.id], null, {
          kind: 'FAMILY_LINKED',
          params: { name: parent.fullName },
          link: '/learn/account',
        });
        return { id: student.id, name: student.fullName, since: link.createdAt.toISOString() };
      });
    } finally {
      if (!wrong) await this.limiter.refund(WRONG_CODES, userId);
    }
  }

  async removeChild(studentId: string): Promise<void> {
    await this.end(studentId, currentUserId(), studentId, '/learn/account');
  }

  // Helpers

  /** Ends a link and tells the other side. */
  private async end(
    studentId: string,
    guardianId: string,
    otherId: string,
    link: string,
  ): Promise<void> {
    const userId = currentUserId();
    await this.database.transaction(async (tx) => {
      // The assistant's consent is given under the same lock, only by a parent still linked.
      await this.repo.lock(tx, studentId);
      if (!(await this.repo.end(tx, studentId, guardianId, userId))) {
        throw otherId === studentId
          ? childNotFound()
          : new AppError('PARENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.audit.record(tx, {
        action: 'family.unlink',
        entityType: 'user',
        entityId: otherId,
      });
      // What this parent allowed ends with the link (M10.4a).
      await this.consents.end(tx, studentId, userId, guardianId);
      const me = await this.accounts.find(tx, userId);
      await setUserScope(tx, otherId);
      await this.notifier.notify(tx, [otherId], null, {
        kind: 'FAMILY_ENDED',
        params: { name: me?.fullName ?? '' },
        link,
      });
    });
  }

  private async people(
    tx: Tx,
    links: StudentGuardianRow[],
    side: 'studentUserId' | 'guardianUserId',
  ): Promise<FamilyPerson[]> {
    const accounts = await this.accounts.findMany(
      tx,
      links.map((l) => l[side]),
    );
    return links.map((l) => ({
      id: l[side],
      name: accounts.get(l[side])?.fullName ?? '',
      since: l.createdAt.toISOString(),
    }));
  }

  private hash(code: string): string {
    return createHmac('sha256', this.env.OTP_PEPPER)
      .update(`parent-code:${code}`)
      .digest('base64url');
  }
}

const childNotFound = () => new AppError('CHILD_NOT_FOUND', HttpStatus.NOT_FOUND);

const limit = (code: 'PARENT_LIMIT' | 'CHILD_LIMIT', max: number) =>
  new AppError(code, HttpStatus.CONFLICT, { extensions: { limit: max } });
