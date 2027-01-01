import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ACCESS_LIST_MAX,
  type AccessGrant,
  type AccessTargetOption,
  cairoToday,
  type grantAccessSchema,
  type revokeAccessSchema,
  type StudentAccess,
  type updateAccessSchema,
  type UsageItem,
  usageLevel,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { termsOf } from '../domain/access-terms.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import type { AccessGrantRow } from '../infrastructure/commerce.schema.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { targetLink } from './target-link.js';

type GrantAccess = z.output<typeof grantAccessSchema>;
type UpdateAccess = z.output<typeof updateAccessSchema>;
type RevokeAccess = z.output<typeof revokeAccessSchema>;
type ListedRow = Awaited<ReturnType<AccessRepository['list']>>[number];

/**
 * Access the team gives by hand (M2.1b): to a student account found by phone or email, for a
 * course or book, until a day or for good. A student counts toward the plan's students while they
 * hold live access (D25); giving access to a new student past the limit is refused.
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AccessRepository,
    private readonly products: ProductRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditLogWriter,
    private readonly notifier: Notifier,
  ) {}

  /** Students with their grants, the newest grant first. */
  async list(): Promise<StudentAccess[]> {
    return this.database.transaction(async (tx) => {
      const rows = await this.repo.list(tx, ACCESS_LIST_MAX);
      const people = await this.accounts.findMany(
        tx,
        rows.map((r) => r.grant.studentUserId),
      );
      const byStudent = new Map<string, StudentAccess>();
      for (const row of rows) {
        const person = people.get(row.grant.studentUserId);
        if (!person) continue;
        let entry = byStudent.get(person.id);
        if (!entry) {
          entry = {
            student: {
              id: person.id,
              fullName: person.fullName,
              phone: person.phone,
              email: person.email,
            },
            grants: [],
          };
          byStudent.set(person.id, entry);
        }
        entry.grants.push(toGrant(row));
      }
      return [...byStudent.values()];
    });
  }

  /** What the team can give: every course and book, with its access terms when on sale. */
  async targets(): Promise<AccessTargetOption[]> {
    return this.database.transaction(async (tx) => {
      const { courses, books } = await this.products.targets(tx);
      return [
        ...courses.map((c) => ({
          kind: 'COURSE' as const,
          id: c.id,
          title: c.title,
          access: c.product ? termsOf(c.product) : null,
        })),
        ...books.map((b) => ({
          kind: 'BOOK' as const,
          id: b.id,
          title: b.title,
          access: b.product ? termsOf(b.product) : null,
        })),
      ];
    });
  }

  /** Active students against the plan's limit, so the team hears before codes are refused. */
  async studentUsage(): Promise<UsageItem> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const used = await this.repo.countActiveStudents(tx, workspaceId);
      const limit = (await this.subscriptions.planInForce(tx, workspaceId)).limits.maxStudents;
      return { used, limit, level: usageLevel(used, limit) };
    });
  }

  async grant(input: GrantAccess): Promise<AccessGrant> {
    checkEnd(input.endsOn);
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      if (!(await this.products.targetExists(tx, input.target))) {
        throw new AppError(
          input.target.kind === 'COURSE' ? 'COURSE_NOT_FOUND' : 'BOOK_NOT_FOUND',
          HttpStatus.NOT_FOUND,
        );
      }
      const student = await this.accounts.findStudent(tx, input.identifier);
      if (!student) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'identifier', code: 'STUDENT_NOT_FOUND' }],
        });
      }
      await this.repo.lockWorkspace(tx, actor.workspaceId);
      const existing = await this.repo.currentFor(tx, student.id, input.target);
      if (existing && (await this.repo.isBehind(tx, existing))) {
        return this.giveNewEdition(tx, existing, input);
      }
      if (existing) {
        throw new AppError('ACCESS_EXISTS', HttpStatus.CONFLICT, {
          extensions: { grantId: existing.id },
        });
      }
      if (!(await this.repo.isActiveStudent(tx, student.id))) {
        const plan = await this.subscriptions.planInForce(tx, actor.workspaceId);
        const used = await this.repo.countActiveStudents(tx, actor.workspaceId);
        if (used >= plan.limits.maxStudents) {
          throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
            extensions: { resource: 'students', used, limit: plan.limits.maxStudents },
          });
        }
      }
      const product = await this.products.find(tx, input.target);
      await this.students.enrol(tx, actor.workspaceId, student.id);
      const grant = await this.repo.insert(tx, {
        workspaceId: actor.workspaceId,
        studentUserId: student.id,
        target: input.target,
        endsOn: input.endsOn,
        source: 'MANUAL',
        productId: product?.onSale ? product.id : null,
        note: input.note || null,
        grantedByUserId: actor.userId,
      });
      await this.audit.record(tx, {
        action: 'commerce.access.grant',
        entityType: 'access_grant',
        entityId: grant.id,
        after: { studentUserId: student.id, target: input.target, endsOn: grant.endsOn },
      });
      const given = await this.one(tx, grant.id);
      await this.notifier.notify(tx, [student.id], actor.workspaceId, {
        kind: 'ACCESS_GRANTED',
        params: { title: given.target.title, endsOn: given.endsOn },
        link: targetLink(input.target),
      });
      return given;
    });
  }

  /** They hold an older edition of the book: the grant moves to the one on show (M9.2). */
  private async giveNewEdition(
    tx: Tx,
    held: AccessGrantRow,
    input: GrantAccess,
  ): Promise<AccessGrant> {
    const { workspaceId, studentUserId } = held;
    const grant = await this.repo.put(tx, held, {
      workspaceId,
      studentUserId,
      target: input.target,
      endsOn: input.endsOn,
      source: 'MANUAL',
      productId: null,
      note: null,
      grantedByUserId: actingMember().userId,
    });
    await this.audit.record(tx, {
      action: 'commerce.access.update',
      entityType: 'access_grant',
      entityId: grant.id,
      before: { endsOn: held.endsOn, edition: held.edition },
      after: { endsOn: grant.endsOn, edition: grant.edition },
    });
    const given = await this.one(tx, grant.id);
    await this.notifier.notify(tx, [studentUserId], workspaceId, {
      kind: 'BOOK_EDITION',
      params: { title: given.target.title },
      link: targetLink(input.target),
    });
    return given;
  }

  /** Moves the last day (longer or shorter), or makes the access never end. */
  async update(id: string, input: UpdateAccess): Promise<AccessGrant> {
    checkEnd(input.endsOn);
    return this.database.transaction(async (tx) => {
      const grant = await this.locked(tx, id, input.version);
      await this.repo.update(tx, grant.id, { endsOn: input.endsOn, version: grant.version + 1 });
      await this.audit.record(tx, {
        action: 'commerce.access.update',
        entityType: 'access_grant',
        entityId: grant.id,
        before: { endsOn: grant.endsOn },
        after: { endsOn: input.endsOn },
      });
      return this.one(tx, grant.id);
    });
  }

  /** Ends the access now (a refund, a mistake). The grant stays for the record. */
  async revoke(id: string, input: RevokeAccess): Promise<void> {
    const actor = actingMember();
    await this.database.transaction(async (tx) => {
      const grant = await this.locked(tx, id, input.version);
      await this.repo.update(tx, grant.id, {
        revokedAt: new Date(),
        revokedByUserId: actor.userId,
        version: grant.version + 1,
      });
      await this.audit.record(tx, {
        action: 'commerce.access.revoke',
        entityType: 'access_grant',
        entityId: grant.id,
        before: { studentUserId: grant.studentUserId, endsOn: grant.endsOn },
      });
    });
  }

  private async locked(tx: Tx, id: string, version: number): Promise<AccessGrantRow> {
    const grant = await this.repo.find(tx, id, true);
    if (!grant || grant.revokedAt) throw new AppError('ACCESS_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (grant.version !== version) {
      throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
        extensions: { currentVersion: grant.version },
      });
    }
    return grant;
  }

  private async one(tx: Tx, id: string): Promise<AccessGrant> {
    const [row] = await this.repo.list(tx, 1, id);
    return toGrant(row);
  }
}

/** A last day must not have passed already (today is fine: access lasts through it). */
function checkEnd(endsOn: string | null): void {
  if (endsOn && endsOn < cairoToday()) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field: 'endsOn', code: 'PAST' }],
    });
  }
}

export function toGrant(row: ListedRow): AccessGrant {
  const g = row.grant;
  return {
    id: g.id,
    target: {
      kind: g.kind,
      id: (g.courseId ?? g.bookId)!,
      title: row.courseTitle ?? row.bookTitle ?? '',
    },
    endsOn: g.endsOn,
    current: row.current,
    source: g.source,
    note: g.note,
    createdAt: g.createdAt.toISOString(),
    version: g.version,
  };
}
