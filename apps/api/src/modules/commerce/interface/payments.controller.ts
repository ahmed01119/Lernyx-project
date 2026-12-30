import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  type CouponQuote,
  createTransferAccountSchema,
  type FileLink,
  type ReceiptDetail,
  type ReceiptItem,
  type ReceiptSummary,
  rejectReceiptSchema,
  type StudentPayment,
  submitReceiptSchema,
  type TransferAccount,
  type TransferCheckout,
  tryCouponSchema,
  updateTransferAccountSchema,
  versionOnlySchema,
} from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { PaymentsService } from '../application/payments.service.js';
import { ReceiptsService } from '../application/receipts.service.js';
import { TransferAccountsService } from '../application/transfer-accounts.service.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');
/** `?gift=true`: paying for somebody else (M8.4). */
const checkoutSchema = z.object({ gift: z.enum(['true', 'false']).default('false') });
type CheckoutQuery = z.output<typeof checkoutSchema>;
const listSchema = z.object({ state: z.enum(['waiting', 'answered']).default('waiting') });

// Read to the end up to this size, so the browser gets a clear answer instead of a cut connection;
// the service holds pictures to RECEIPT_MAX_BYTES.
const UPLOAD_CUT_BYTES = 8 * 1024 * 1024;

/** Where students send money (M2.3): the owner's alone, for reading too. */
@Controller('workspace/transfer-accounts')
@WorkspaceRoute()
@RequirePermission('commerce.transfer_account.manage')
// Public pages say whether a course or book can be paid for by transfer.
@UseInterceptors(ForgetPublicPage)
export class TransferAccountsController {
  constructor(private readonly accounts: TransferAccountsService) {}

  @Get()
  async list(): Promise<{ data: TransferAccount[] }> {
    return { data: await this.accounts.list() };
  }

  @Post()
  async create(
    @Body({ schema: createTransferAccountSchema })
    body: z.output<typeof createTransferAccountSchema>,
  ): Promise<{ data: TransferAccount }> {
    return { data: await this.accounts.create(body) };
  }

  @Put(':id')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateTransferAccountSchema })
    body: z.output<typeof updateTransferAccountSchema>,
  ): Promise<{ data: TransferAccount }> {
    return { data: await this.accounts.update(id, body) };
  }
}

/**
 * Reviewing receipts (M2.3). Seeing them needs `commerce.receipt.view`; answering,
 * `commerce.receipt.approve`. Accepting is selling, so it also needs an active plan (D26).
 */
@Controller('workspace/receipts')
@WorkspaceRoute()
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get()
  @RequirePermission('commerce.receipt.view')
  async list(
    @Query({ schema: listSchema }) query: z.output<typeof listSchema>,
  ): Promise<{ data: ReceiptItem[] }> {
    return { data: await this.receipts.list(query.state === 'waiting') };
  }

  @Get('summary')
  @RequirePermission('commerce.receipt.view')
  async summary(): Promise<{ data: ReceiptSummary }> {
    return { data: await this.receipts.summary() };
  }

  @Get(':id')
  @RequirePermission('commerce.receipt.view')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ReceiptDetail }> {
    return { data: await this.receipts.detail(id) };
  }

  @Post(':id/approve')
  @RequirePermission('commerce.receipt.approve')
  @RequireActivePlan()
  @HttpCode(HttpStatus.OK)
  async approve(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: versionOnlySchema }) body: z.output<typeof versionOnlySchema>,
  ): Promise<{ data: ReceiptDetail }> {
    return { data: await this.receipts.approve(id, body.version) };
  }

  @Post(':id/reject')
  @RequirePermission('commerce.receipt.approve')
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: rejectReceiptSchema }) body: z.output<typeof rejectReceiptSchema>,
  ): Promise<{ data: ReceiptDetail }> {
    return { data: await this.receipts.reject(id, body) };
  }
}

/** A student paying one teacher by transfer (M2.3). The teacher's address names the workspace. */
@Controller('learn/t/:slug')
export class CheckoutController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('courses/:id/checkout')
  async course(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: checkoutSchema }) { gift }: CheckoutQuery,
  ): Promise<{ data: TransferCheckout }> {
    return { data: await this.payments.checkout(slug, { kind: 'COURSE', id }, gift === 'true') };
  }

  @Get('books/:id/checkout')
  async book(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: checkoutSchema }) { gift }: CheckoutQuery,
  ): Promise<{ data: TransferCheckout }> {
    return { data: await this.payments.checkout(slug, { kind: 'BOOK', id }, gift === 'true') };
  }

  @Get('bundles/:id/checkout')
  async bundle(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: checkoutSchema }) { gift }: CheckoutQuery,
  ): Promise<{ data: TransferCheckout }> {
    return { data: await this.payments.checkout(slug, { kind: 'BUNDLE', id }, gift === 'true') };
  }

  /** What a coupon makes the price (M8.1); nothing is kept until the receipt is sent. */
  @Post('coupon')
  @HttpCode(HttpStatus.OK)
  async coupon(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: tryCouponSchema }) body: z.output<typeof tryCouponSchema>,
  ): Promise<{ data: CouponQuote }> {
    return { data: await this.payments.tryCoupon(slug, body.target, body.code, body.gift) };
  }

  /** `multipart/form-data`: the fields and the picture, as `receipt`. */
  @Post('payments')
  @UseInterceptors(
    FileInterceptor('receipt', {
      limits: { fileSize: UPLOAD_CUT_BYTES, files: 1, fields: 14, fieldSize: 1024 },
    }),
  )
  async submit(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: submitReceiptSchema }) body: z.output<typeof submitReceiptSchema>,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<{ data: StudentPayment }> {
    return { data: await this.payments.submit(slug, body, file?.buffer) };
  }
}

/** A student's own payments with every teacher (M2.3). */
@Controller('learn/payments')
export class MyPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  async list(): Promise<{ data: StudentPayment[] }> {
    return { data: await this.payments.mine() };
  }

  @Get(':id/image')
  async image(@Param('id', { schema: idSchema }) id: string): Promise<{ data: FileLink }> {
    return { data: await this.payments.image(id) };
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: versionOnlySchema }) body: z.output<typeof versionOnlySchema>,
  ): Promise<void> {
    await this.payments.cancel(id, body.version);
  }
}
