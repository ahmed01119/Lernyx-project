import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  type AccessTerms,
  type BundleItem,
  cairoToday,
  type CheckoutItem,
  type CheckoutState,
  type CouponIssue,
  type CouponQuote,
  type FileLink,
  MY_PAYMENTS_MAX,
  RECEIPT_MAX_BYTES,
  type SaleTarget,
  type StudentPayment,
  type submitReceiptSchema,
  type TransferCheckout,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MEDIA_STORAGE, type MediaStorage } from '../../content/application/media-storage.port.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { columnsOf, lastDayAfter, termsOf } from '../domain/access-terms.js';
import { readReceipt } from '../domain/receipt-image.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { BundleRepository } from '../infrastructure/bundle.repository.js';
import { PaymentRepository, type PaymentRow } from '../infrastructure/payment.repository.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { targetNotFound, targetOf } from '../infrastructure/sale-target.js';
import { CouponCheck } from './coupon-check.js';
import { receiptFile, RECEIPT_URL_SECONDS } from './receipt-file.js';
import { StudentPlaces } from './student-places.js';

type SubmitReceipt = z.output<typeof submitReceiptSchema>;
interface Teacher {
  id: string;
  slug: string;
  name: string;
}

/** Receipts one student may send in an hour, refused tries included: each is a picture to read. */
const SENDING: RateLimit = { name: 'receipt-user', limit: 10, windowSeconds: 3600 };

/** Coupons one student may try in an hour, so codes are not guessed. */
const TRYING: RateLimit = { name: 'coupon-user', limit: 30, windowSeconds: 3600 };

const COUPON_ERRORS = {
  CLOSED: 'COUPON_NOT_FOUND',
  EXPIRED: 'COUPON_EXPIRED',
  USED_UP: 'COUPON_USED_UP',
  ALREADY_USED: 'COUPON_ALREADY_USED',
} as const satisfies Record<CouponIssue, string>;

/**
 * A student pays by transfer (M2.3): sees where to send the money, uploads the receipt, follows
 * its answer. Everything that would stop the payment is said before they send money; once they
 * have sent it, a receipt is refused only when the team could do nothing with it.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly payments: PaymentRepository,
    private readonly access: AccessRepository,
    private readonly products: ProductRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly places: StudentPlaces,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly notifier: Notifier,
    private readonly coupons: CouponCheck,
    private readonly bundles: BundleRepository,
  ) {}

  /** What the payment page shows: the price, the open accounts and the last payment. */
  async checkout(slug: string, target: SaleTarget): Promise<TransferCheckout> {
    const userId = currentUserId();
    return this.inTeacher(slug, userId, async (tx, teacher) => {
      const item = await this.products.shown(tx, target);
      if (!item) throw targetNotFound(target);
      const product = item.live ? await this.products.find(tx, target) : undefined;
      const price =
        product?.onSale && !past(product)
          ? { pricePiasters: product.pricePiasters, access: termsOf(product) }
          : null;
      const accounts = price ? await this.payments.accounts(tx, teacher.id, true) : [];
      const latest = await this.payments.latest(tx, teacher.id, userId, target);
      const { version: bundleVersion, contents } = await this.contents(tx, teacher.id, target);
      const items = price ? await this.gains(tx, userId, contents, price.access) : [];

      const state = async (): Promise<CheckoutState> => {
        if ((await this.accounts.studentGrade(tx, userId)) === undefined) return 'STUDENTS_ONLY';
        if (!price || !accounts.length) return 'NOT_OFFERED';
        if (!items.some((i) => i.adds)) return 'HELD';
        if (await this.students.isBanned(tx, teacher.id, userId)) return 'UNAVAILABLE';
        const place = await this.places.check(tx, teacher.id, userId);
        return place.state === 'OK' ? 'OPEN' : 'UNAVAILABLE';
      };
      const now = await state();
      const coupons =
        now === 'OPEN' &&
        !!price &&
        (await this.coupons.anyFor(tx, teacher.id, userId, target, price.pricePiasters));
      return {
        state: now,
        target: { ...target, title: item.title },
        teacher: { slug: teacher.slug, name: teacher.name },
        price,
        items: target.kind === 'BUNDLE' ? items : [],
        bundleVersion,
        // Also when an earlier receipt's coupon is to be sent again (see `tryCoupon`).
        coupons: coupons || (now === 'OPEN' && resends(latest)),
        accounts:
          now === 'OPEN'
            ? accounts.map(({ id, method, account, holderName }) => ({
                id,
                method,
                account,
                holderName,
              }))
            : [],
        latest: latest
          ? toPayment(
              latest,
              item.title,
              teacher,
              (await this.bundles.paidItems(tx, [latest.id]))(latest.id),
            )
          : null,
      };
    });
  }

  /**
   * What a coupon makes the price. A student whose receipt was refused may send it again with the
   * same coupon even after it stopped working: they already sent the lowered amount.
   */
  async tryCoupon(slug: string, target: SaleTarget, code: string): Promise<CouponQuote> {
    const userId = currentUserId();
    await this.limiter.hit(TRYING, userId);
    return this.inTeacher(slug, userId, async (tx, teacher) => {
      const item = await this.products.shown(tx, target);
      if (!item) throw targetNotFound(target);
      const product = item.live ? await this.products.find(tx, target) : undefined;
      if (!product?.onSale || past(product)) {
        throw new AppError('PAYMENT_NOT_OFFERED', HttpStatus.CONFLICT);
      }
      const { issue, pricePiasters, discountPiasters } = await this.coupons.check(
        tx,
        teacher.id,
        userId,
        code,
        target,
        product.pricePiasters,
      );
      if (issue) {
        const latest = await this.payments.latest(tx, teacher.id, userId, target);
        if (!resends(latest) || latest?.couponCode !== code) {
          throw new AppError(COUPON_ERRORS[issue], HttpStatus.CONFLICT);
        }
      }
      return { code, pricePiasters, discountPiasters };
    });
  }

  /** Keeps the receipt for the team to review, with the price and terms in force now. */
  async submit(
    slug: string,
    input: SubmitReceipt,
    picture: Uint8Array | undefined,
  ): Promise<StudentPayment> {
    const userId = currentUserId();
    if (!picture?.length) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'receipt', code: 'REQUIRED' }],
      });
    }
    if (picture.length > RECEIPT_MAX_BYTES) {
      throw new AppError('PHOTO_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
        extensions: { limitBytes: RECEIPT_MAX_BYTES },
      });
    }
    await this.limiter.hit(SENDING, userId);
    const image = await readReceipt(picture);
    if (!image) throw new AppError('PHOTO_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);

    const target: SaleTarget = { kind: input.kind, id: input.targetId };
    let written: string | undefined;
    try {
      return await this.inTeacher(slug, userId, async (tx, teacher) => {
        if ((await this.accounts.studentGrade(tx, userId)) === undefined) {
          throw new AppError('STUDENT_ACCOUNT_REQUIRED', HttpStatus.FORBIDDEN);
        }
        if (await this.students.isBanned(tx, teacher.id, userId)) {
          throw new AppError('STUDENT_BANNED', HttpStatus.FORBIDDEN);
        }
        // With the workspace's grants: two receipts sent at once, or one sent while another is
        // being accepted, are looked at one after the other.
        await this.access.lockWorkspace(tx, teacher.id);
        const item = await this.products.shown(tx, target);
        if (!item) throw targetNotFound(target);
        const latest = await this.payments.latest(tx, teacher.id, userId, target);
        if (latest?.state === 'PENDING') {
          // The same receipt sent again (a lost answer, a second tap) gets the same answer.
          if (latest.reference === input.reference) {
            const paid = await this.bundles.paidItems(tx, [latest.id]);
            return toPayment(latest, item.title, teacher, paid(latest.id));
          }
          throw new AppError('PAYMENT_PENDING', HttpStatus.CONFLICT);
        }
        // An account closed a moment ago is fine: the money already went there.
        const account = await this.payments.account(tx, input.accountId);
        const product = item.live ? await this.products.find(tx, target) : undefined;
        if (!product?.onSale || past(product) || !account) {
          throw new AppError('PAYMENT_NOT_OFFERED', HttpStatus.CONFLICT);
        }
        // The money may have gone out while the coupon still worked, so one that has just stopped
        // working is noted for the reviewer rather than refused.
        const coupon = input.coupon
          ? await this.coupons.check(
              tx,
              teacher.id,
              userId,
              input.coupon,
              target,
              product.pricePiasters,
            )
          : undefined;
        const pricePiasters = coupon?.pricePiasters ?? product.pricePiasters;
        if (pricePiasters !== input.pricePiasters) {
          throw new AppError('PRICE_CHANGED', HttpStatus.CONFLICT);
        }
        const terms = termsOf(product);
        const { version, contents } = await this.contents(tx, teacher.id, target);
        if (version !== null && version !== input.bundleVersion) {
          throw new AppError('BUNDLE_CHANGED', HttpStatus.CONFLICT);
        }
        if (!(await this.gains(tx, userId, contents, terms)).some((i) => i.adds)) {
          throw new AppError('PAYMENT_ADDS_NOTHING', HttpStatus.CONFLICT);
        }
        if (await this.payments.referenceUsed(tx, teacher.id, input.reference)) {
          throw new AppError('RECEIPT_REFERENCE_USED', HttpStatus.CONFLICT);
        }

        const imageRef = this.storage.newRef(teacher.id);
        written = imageRef;
        await this.storage.write(imageRef, image.bytes);
        const row = await this.payments.insert(tx, {
          workspaceId: teacher.id,
          studentUserId: userId,
          target,
          productId: product.id,
          pricePiasters,
          couponId: coupon?.id,
          couponCode: coupon?.code,
          discountPiasters: coupon?.discountPiasters,
          couponIssue: coupon?.issue,
          ...columnsOf(terms),
          transferAccountId: account.id,
          method: account.method,
          paidTo: account.account,
          sender: input.sender,
          reference: input.reference,
          imageRef,
          imageBytes: image.bytes.length,
          imageMarks: image.fingerprint.marks,
          imageFaint: image.fingerprint.faint,
        });
        if (target.kind === 'BUNDLE') {
          await this.bundles.addPaidItems(tx, teacher.id, row.id, contents);
        }
        await this.audit.record(tx, {
          action: 'commerce.payment.submit',
          entityType: 'payment_request',
          entityId: row.id,
          after: {
            target,
            pricePiasters: row.pricePiasters,
            coupon: row.couponCode ?? undefined,
            method: row.method,
            paidTo: row.paidTo,
            reference: row.reference,
          },
        });
        await this.notifier.notifyTeam(tx, teacher.id, 'commerce.receipt.approve', {
          kind: 'RECEIPTS_WAITING',
          link: '/w/{slug}/receipts',
          groupKey: 'receipts',
        });
        return toPayment(row, item.title, teacher, target.kind === 'BUNDLE' ? contents : []);
      });
    } catch (error) {
      if (written) await this.storage.remove(written).catch(() => undefined);
      throw error;
    }
  }

  /** The student's payments with every teacher, newest first. */
  async mine(): Promise<StudentPayment[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        const rows = (await this.payments.ofStudent(tx, userId, MY_PAYMENTS_MAX)).filter((r) =>
          shownOnPlatform(r.workspaceId),
        );
        const told = new Map<string, StudentPayment>();
        for (const workspaceId of new Set(rows.map((r) => r.workspaceId))) {
          const own = rows.filter((r) => r.workspaceId === workspaceId);
          const teacher = await this.students.workspaceName(tx, workspaceId);
          if (!teacher) continue;
          // Titles belong to the teacher's workspace, so they are read in its scope.
          await setWorkspaceScope(tx, workspaceId);
          const titles = await this.payments.titles(tx, own);
          const items = await this.bundles.paidItems(
            tx,
            own.map((r) => r.id),
          );
          for (const row of own) {
            const title = titles.get(targetOf(row).id) ?? '';
            told.set(row.id, toPayment(row, title, teacher, items(row.id)));
          }
        }
        return rows.map((r) => told.get(r.id)).filter((p) => p !== undefined);
      },
      { userId },
    );
  }

  /** The student changes their mind while nobody has answered yet. */
  async cancel(id: string, version: number): Promise<void> {
    const userId = currentUserId();
    await this.database.transaction(
      async (tx) => {
        const { workspaceId } = await this.own(tx, id, userId);
        await setWorkspaceScope(tx, workspaceId);
        const payment = (await this.payments.find(tx, workspaceId, id, true))!;
        if (payment.state !== 'PENDING' || payment.version !== version) {
          throw new AppError('PAYMENT_REVIEWED', HttpStatus.CONFLICT);
        }
        await this.payments.answer(tx, payment, { state: 'CANCELLED' });
        await this.audit.record(tx, {
          action: 'commerce.payment.cancel',
          entityType: 'payment_request',
          entityId: id,
        });
      },
      { userId },
    );
  }

  /** A short-lived address of the student's own receipt. */
  async image(id: string): Promise<FileLink> {
    const userId = currentUserId();
    const payment = await this.database.transaction((tx) => this.own(tx, id, userId), { userId });
    return { url: await this.storage.fileUrl(receiptFile(payment), RECEIPT_URL_SECONDS) };
  }

  private async own(tx: Tx, id: string, userId: string): Promise<PaymentRow> {
    const payment = await this.payments.findOwn(tx, userId, id);
    if (!payment) throw new AppError('PAYMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return payment;
  }

  /** What the target opens: a bundle's items (with its version), or the course or book itself. */
  private async contents(
    tx: Tx,
    workspaceId: string,
    target: SaleTarget,
  ): Promise<{ version: number | null; contents: BundleItem[] }> {
    if (target.kind !== 'BUNDLE') {
      return { version: null, contents: [{ kind: target.kind, id: target.id, title: '' }] };
    }
    const [row] = await this.bundles.list(tx, workspaceId, 1, target.id);
    if (!row) throw targetNotFound(target);
    return {
      version: row.bundle.version,
      contents: (await this.bundles.contents(tx, [target.id]))(target.id),
    };
  }

  /** What the student holds of these now, and whether the terms would make it last longer. */
  private async gains(
    tx: Tx,
    userId: string,
    items: (AccessTarget & { title: string })[],
    terms: AccessTerms,
  ): Promise<CheckoutItem[]> {
    const found: CheckoutItem[] = [];
    for (const { kind, id, title } of items) {
      const held = await this.access.currentFor(tx, userId, { kind, id });
      const adds = lastDayAfter(terms, cairoToday(), held) !== undefined;
      found.push({ kind, id, title, held: held ? { endsOn: held.endsOn } : null, adds });
    }
    return found;
  }

  private inTeacher<T>(
    slug: string,
    userId: string,
    fn: (tx: Tx, teacher: Teacher) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(
      async (tx) => {
        const teacher = await this.students.openWorkspaceBySlug(tx, slug);
        if (!teacher) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
        await setWorkspaceScope(tx, teacher.id);
        return fn(tx, teacher);
      },
      { userId },
    );
  }
}

/** A price whose last day has passed sells nothing. */
function past(product: { accessUntil: string | null }): boolean {
  return !!product.accessUntil && product.accessUntil < cairoToday();
}

/** The last receipt was refused and had a coupon: it may be sent again. */
function resends(latest: PaymentRow | undefined): boolean {
  return latest?.state === 'REJECTED' && !!latest.couponCode;
}

function toPayment(
  row: PaymentRow,
  title: string,
  teacher: { slug: string; name: string },
  items: BundleItem[],
): StudentPayment {
  return {
    id: row.id,
    target: { ...targetOf(row), title },
    items: items.map(({ kind, id, title: name }) => ({ kind, id, title: name })),
    teacher: { slug: teacher.slug, name: teacher.name },
    pricePiasters: row.pricePiasters,
    coupon: row.couponCode
      ? { code: row.couponCode, discountPiasters: row.discountPiasters }
      : null,
    access: termsOf(row),
    method: row.method,
    paidTo: row.paidTo,
    reference: row.reference,
    state: row.state,
    rejectReason: row.rejectReason,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    version: row.version,
  };
}
