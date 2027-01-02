import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CENTER_PAYMENT_LIMITS,
  type CenterDue,
  type CenterReceipt,
  type CollectRequest,
  type CollectResult,
  type DiscountRequest,
  type PrintedReceipt,
  type StudentAccount,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import type { ActingMember } from '../../workspaces/application/acting-member.js';
import { allocate } from '../domain/dues.js';
import { AttendanceRepository } from '../infrastructure/attendance.repository.js';
import { BranchRepository } from '../infrastructure/branch.repository.js';
import {
  CenterPaymentRepository,
  type DueScope,
  type DueWithGroup,
  type ReceiptWithBranch,
} from '../infrastructure/center-payment.repository.js';
import type { CenterStudentRow } from '../infrastructure/centers.schema.js';
import { GroupClassRepository } from '../infrastructure/group-class.repository.js';
import { center } from './center-member.js';

const VIEW = 'centers.payment.view';
const COLLECT = 'centers.payment.collect';
const ADJUST = 'centers.payment.adjust';

const has = (member: ActingMember, permission: string): boolean =>
  (member.permissions as readonly string[]).includes(permission);

/** Members who see what students owe: the desk, the accountant, the owner. */
export const seesPayments = (member: ActingMember): boolean =>
  has(member, VIEW) || has(member, COLLECT) || has(member, ADJUST);

const cairoDay = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);

/**
 * Cash at a center's desk (M5.8, D129). Dues are made as they fall due; receipts pay them oldest
 * first. The desk (`centers.payment.collect`) writes receipts and voids its own the same day;
 * discounts and older voids need `centers.payment.adjust`. Everything is in the activity log.
 */
@Injectable()
export class CenterPaymentsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: CenterPaymentRepository,
    private readonly students: AttendanceRepository,
    private readonly sessions: GroupClassRepository,
    private readonly branches: BranchRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
  ) {}

  async account(studentId: string): Promise<StudentAccount> {
    const member = center();
    if (!seesPayments(member)) throw denied();
    return this.database.transaction(async (tx) =>
      this.accountOf(tx, member, await this.studentOf(tx, studentId)),
    );
  }

  async collect(studentId: string, input: CollectRequest): Promise<CollectResult> {
    const member = center();
    if (!has(member, COLLECT)) throw denied();
    return this.database.transaction(async (tx) => {
      const student = await this.studentOf(tx, studentId);
      if (input.branchId && !(await this.branches.find(tx, member.workspaceId, input.branchId))) {
        throw new AppError('BRANCH_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const row = await this.repo.insertReceipt(tx, {
        workspaceId: member.workspaceId,
        studentId,
        amountPiasters: input.amountPiasters,
        method: input.method,
        note: input.note ?? null,
        branchId: input.branchId ?? null,
        collectedByUserId: member.userId,
      });
      await this.audit.record(tx, {
        action: 'centers.payment.collect',
        entityType: 'center_receipt',
        entityId: row.id,
        after: { number: row.number, student: student.studentNumber, amount: row.amountPiasters },
      });
      const account = await this.accountOf(tx, member, student);
      return { account, receipt: account.receipts.find((r) => r.id === row.id)! };
    });
  }

  /** The desk voids its own receipt the day it wrote it; any other needs `adjust`. */
  async voidReceipt(id: string, reason: string): Promise<StudentAccount> {
    const member = center();
    if (!has(member, COLLECT) && !has(member, ADJUST)) throw denied();
    return this.database.transaction(async (tx) => {
      const receipt = await this.repo.receipt(tx, id);
      if (!receipt) throw new AppError('CENTER_RECEIPT_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (receipt.voidedAt) throw new AppError('RECEIPT_VOIDED', HttpStatus.CONFLICT);
      const own =
        receipt.collectedByUserId === member.userId &&
        cairoDay(receipt.createdAt) === cairoDay(new Date());
      if (!has(member, ADJUST) && !own) {
        throw new AppError('VOID_NEEDS_ADJUST', HttpStatus.FORBIDDEN);
      }
      await this.repo.voidReceipt(tx, id, member.userId, reason);
      const student = await this.studentOf(tx, receipt.studentId);
      await this.audit.record(tx, {
        action: 'centers.payment.void',
        entityType: 'center_receipt',
        entityId: id,
        before: { number: receipt.number, amount: receipt.amountPiasters },
        after: { reason, student: student.studentNumber },
      });
      return this.accountOf(tx, member, student);
    });
  }

  /** Takes money off one due, all of it to waive it, or none to take a discount back. */
  async discount(dueId: string, input: DiscountRequest): Promise<StudentAccount> {
    const member = center();
    if (!has(member, ADJUST)) throw denied();
    return this.database.transaction(async (tx) => {
      const due = await this.repo.due(tx, dueId);
      if (!due) throw new AppError('DUE_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (input.amountPiasters > due.amountPiasters) {
        throw new AppError('DISCOUNT_TOO_BIG', HttpStatus.BAD_REQUEST);
      }
      const reason = input.amountPiasters ? (input.reason ?? null) : null;
      await this.repo.discount(tx, dueId, input.amountPiasters, reason, member.userId);
      const student = await this.studentOf(tx, due.studentId);
      await this.audit.record(tx, {
        action: 'centers.payment.discount',
        entityType: 'center_due',
        entityId: dueId,
        before: { discount: due.discountPiasters },
        after: { discount: input.amountPiasters, reason, student: student.studentNumber },
      });
      return this.accountOf(tx, member, student);
    });
  }

  /** One receipt, to print. */
  async printed(id: string): Promise<PrintedReceipt> {
    const member = center();
    if (!seesPayments(member)) throw denied();
    return this.database.transaction(async (tx) => {
      const receipt = await this.repo.receipt(tx, id);
      if (!receipt) throw new AppError('CENTER_RECEIPT_NOT_FOUND', HttpStatus.NOT_FOUND);
      const student = await this.studentOf(tx, receipt.studentId);
      const { owedPiasters, creditPiasters } = await this.balance(tx, member, student.id);
      const [shown] = await this.receiptsOut(tx, [receipt]);
      return {
        center: await this.sessions.centerName(tx, member.workspaceId),
        student: { number: student.studentNumber, fullName: student.fullName },
        receipt: shown,
        owedPiasters,
        creditPiasters,
      };
    });
  }

  // ---- For other parts of the centers module ----

  /** Brings dues up to date, e.g. before a group's price changes, so earlier ones keep it. */
  async sync(tx: Tx, workspaceId: string, scope: DueScope): Promise<void> {
    await this.repo.sync(tx, workspaceId, scope);
  }

  /** What each of these students still owes in one group, for its page. */
  async owedInGroup(
    tx: Tx,
    member: ActingMember,
    groupId: string,
    studentIds: string[],
  ): Promise<Map<string, number>> {
    await this.repo.sync(tx, member.workspaceId, { studentIds });
    const dues = await this.repo.dues(tx, studentIds);
    const paid = await this.repo.paid(tx, studentIds);
    const owed = new Map<string, number>();
    for (const id of studentIds) {
      const { dues: theirs } = allocate(
        dues.filter((d) => d.studentId === id),
        paid.get(id) ?? 0,
      );
      owed.set(
        id,
        theirs.filter((d) => d.groupId === groupId).reduce((sum, d) => sum + d.leftPiasters, 0),
      );
    }
    return owed;
  }

  /** What a student owes at the center and has paid ahead. */
  async balance(
    tx: Tx,
    member: ActingMember,
    studentId: string,
  ): Promise<{ owedPiasters: number; creditPiasters: number }> {
    await this.repo.sync(tx, member.workspaceId, { studentIds: [studentId] });
    const dues = await this.repo.dues(tx, [studentId]);
    const paid = (await this.repo.paid(tx, [studentId])).get(studentId) ?? 0;
    const { owedPiasters, creditPiasters } = allocate(dues, paid);
    return { owedPiasters, creditPiasters };
  }

  // ---- Helpers ----

  private async accountOf(
    tx: Tx,
    member: ActingMember,
    student: CenterStudentRow,
  ): Promise<StudentAccount> {
    await this.repo.sync(tx, member.workspaceId, { studentIds: [student.id] });
    const dues = await this.repo.dues(tx, [student.id]);
    const paid = (await this.repo.paid(tx, [student.id])).get(student.id) ?? 0;
    const allocated = allocate(dues, paid);
    const receipts = await this.repo.receipts(tx, student.id, CENTER_PAYMENT_LIMITS.shownReceipts);
    return {
      student: {
        id: student.id,
        number: student.studentNumber,
        fullName: student.fullName,
        phone: student.phone,
      },
      center: await this.sessions.centerName(tx, member.workspaceId),
      owedPiasters: allocated.owedPiasters,
      creditPiasters: allocated.creditPiasters,
      dues: allocated.dues.map(dueOut),
      receipts: await this.receiptsOut(tx, receipts),
    };
  }

  private async receiptsOut(tx: Tx, rows: ReceiptWithBranch[]): Promise<CenterReceipt[]> {
    const names = await this.accounts.findMany(tx, [
      ...new Set(rows.flatMap((r) => [r.collectedByUserId, r.voidedByUserId ?? []].flat())),
    ]);
    const name = (id: string) => names.get(id)?.fullName ?? '';
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      amountPiasters: r.amountPiasters,
      method: r.method,
      note: r.note,
      at: r.createdAt.toISOString(),
      by: name(r.collectedByUserId),
      branch: r.branchName,
      voided:
        r.voidedAt && r.voidedByUserId
          ? { at: r.voidedAt.toISOString(), by: name(r.voidedByUserId), reason: r.voidReason ?? '' }
          : null,
    }));
  }

  private async studentOf(tx: Tx, id: string): Promise<CenterStudentRow> {
    const student = await this.students.student(tx, id);
    if (!student) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return student;
  }
}

function dueOut(
  d: DueWithGroup & { paidPiasters: number; leftPiasters: number; status: CenterDue['status'] },
): CenterDue {
  return {
    id: d.id,
    group: { id: d.groupId, name: d.groupName },
    kind: d.kind,
    month: d.month ? d.month.slice(0, 7) : null,
    sessionAt: d.sessionAt ? d.sessionAt.toISOString() : null,
    amountPiasters: d.amountPiasters,
    discountPiasters: d.discountPiasters,
    discountReason: d.discountReason,
    paidPiasters: d.paidPiasters,
    leftPiasters: d.leftPiasters,
    status: d.status,
  };
}

const denied = () => new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
