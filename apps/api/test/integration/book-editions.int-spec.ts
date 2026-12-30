import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  BookDetail,
  BookReading,
  CodeBatch,
  CodeExport,
  PublicBook,
  NotificationItem,
  StudentPayment,
  TransferAccount,
  TransferCheckout,
  UploadTicket,
  LibraryItem,
} from '@edu/shared';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-editions-'));

// Editions of a book over HTTP (M9.2): given to those who hold it or sold again, and who reads which.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'kitab-el-fizya-2026';
const device = (n: number) => ({
  id: `edition-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('book editions', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
  let appDb: TestDatabase;
  let gradeLevelId: string;
  let subjectId: string;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      MEDIA_STORAGE_DIR: mediaDir,
    });
    otp = new Capture<OtpMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(new Capture<MailMessage>())
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    appDb = connect(inject('appDatabaseUrl'));
    gradeLevelId = (
      await owner.pool.query<{ id: string }>(
        `select id from grade_levels where is_active order by sort_order limit 1`,
      )
    ).rows[0].id;
    subjectId = (
      await owner.pool.query<{ id: string }>(`select id from subjects where code = 'PHYSICS'`)
    ).rows[0].id;
  });

  afterAll(async () => {
    await app.close();
    await Promise.all([owner.pool.end(), appDb.pool.end()]);
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.edition@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `User ${n}`,
        identifier,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.sent.findLast((m) => m.destination === identifier)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return {
      email: identifier,
      token: verified.body.data.accessToken as string,
      userId: verified.body.data.user.id as string,
    };
  }

  const as = (token: string, workspaceId?: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (workspaceId) headers['X-Workspace-Id'] = workspaceId;
    return headers;
  };

  /** An approved teacher workspace with a paid plan (admin approval is M0.5's job). */
  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const slug = `edition-teacher-${next()}`;
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('TEST_TEAM', 'فريق', 'Team')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, 1000, 100, 50 from platform_plans where code = 'TEST_TEAM'
      on conflict do nothing`);
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'TEST_TEAM'`,
      [workspaceId],
    );
    await app.get(RedisService).client.flushall();
    return {
      headers: as(teacher.token, workspaceId),
      workspaceId,
      slug,
      token: teacher.token,
      userId: teacher.userId,
    };
  }

  const api = '/api/v1/workspace';

  async function pdf(pages: number): Promise<Buffer> {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
    return Buffer.from(await doc.save());
  }
  async function newBook(headers: Record<string, string>) {
    const res = await http
      .post(`${api}/books`)
      .set(headers)
      .send({ title: 'Physics notes', gradeLevelId, subjectId, description: 'Chapter one' })
      .expect(201);
    return res.body.data as BookDetail;
  }

  async function uploadFile(
    headers: Record<string, string>,
    bookId: string,
    bytes: Buffer,
    edition?: { label?: string; changes?: string; giveToHolders: boolean },
    status = 200,
  ) {
    const ticket = (
      await http
        .post(`${api}/books/${bookId}/file`)
        .set(headers)
        .send({ kind: 'DOCUMENT', fileName: 'notes.pdf', sizeBytes: bytes.length })
        .expect(201)
    ).body.data as UploadTicket;
    await http
      .put(ticket.uploadUrl)
      .set('Upload-Offset', '0')
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
    return http
      .post(`${api}/books/${bookId}/file/${ticket.media.id}/complete`)
      .set(headers)
      .send(edition ? { edition } : {})
      .expect(status);
  }

  /** Pages of an older edition's file, as the team opens it. */
  async function pagesOf(headers: Record<string, string>, bookId: string, number: number) {
    const { url } = (
      await http.get(`${api}/books/${bookId}/editions/${number}/file-url`).set(headers).expect(200)
    ).body.data as { url: string };
    const file = await http
      .get(url)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    return (await PDFDocument.load(file.body as Buffer)).getPageCount();
  }

  /** A receipt like a transfer app's, different for each number. */
  const picture = (reference: string) =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2300">
          <rect width="1080" height="2300" fill="#fff"/><rect width="1080" height="420" fill="#5b2a86"/>
          <g font-family="sans-serif" font-size="90"><text x="90" y="700">300 EGP</text>
          ${[...reference].map((d, i) => `<rect x="${90 + i * 70}" y="${900 + Number(d) * 110}" width="50" height="70"/>`).join('')}
          </g></svg>`,
      ),
    )
      .png()
      .toBuffer();

  const ok = (res: { status: number; body: unknown }, status: number) => {
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return (res.body as { data: unknown }).data;
  };
  const refused = (res: { status: number; body: unknown }, status: number, code: string) =>
    expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
      status,
      code,
    });

  /** A published book of 5 pages, sold for ever at 300, with a way to pay. */
  async function shop(price: object = {}) {
    const teacher = await teacherWorkspace();
    const { headers } = teacher;
    const { id } = await newBook(headers);
    const ready = (await uploadFile(headers, id, await pdf(5))).body.data as BookDetail;
    await http
      .post(`${api}/books/${id}/publish`)
      .set(headers)
      .send({ version: ready.version })
      .expect(200);
    await http
      .put(`${api}/books/${id}/price`)
      .set(headers)
      .send({ pricePiasters: 30000, access: { kind: 'FOREVER' }, ...price })
      .expect(200);
    const account = ok(
      await http
        .post(`${api}/transfer-accounts`)
        .set(headers)
        .send({ method: 'INSTAPAY', account: 'Hany.K@instapay', holderName: 'Hany Kamal' }),
      201,
    ) as TransferAccount;
    return { ...teacher, id, account };
  }
  type Shop = Awaited<ReturnType<typeof shop>>;
  type Student = Awaited<ReturnType<typeof signUp>>;

  const give = (s: Shop, student: Student, endsOn: string | null = null) =>
    http
      .post(`${api}/access`)
      .set(s.headers)
      .send({ identifier: student.email, target: { kind: 'BOOK', id: s.id }, endsOn });
  const release = async (
    s: Shop,
    pages: number,
    giveToHolders: boolean,
    more: { label?: string; changes?: string } = {},
  ) =>
    (await uploadFile(s.headers, s.id, await pdf(pages), { giveToHolders, ...more })).body
      .data as BookDetail;
  /** How many pages the book has for this student. */
  const reads = async (s: Shop, student: Student) => {
    const res = await http
      .get(`/api/v1/learn/t/${s.slug}/books/${s.id}/read`)
      .set(as(student.token));
    return (ok(res, 200) as BookReading).pages.length;
  };
  const shelf = async (student: Student) =>
    (ok(await http.get('/api/v1/learn/library').set(as(student.token)), 200) as LibraryItem[])[0];
  const checkout = async (s: Shop, student: Student) =>
    ok(
      await http.get(`/api/v1/learn/t/${s.slug}/books/${s.id}/checkout`).set(as(student.token)),
      200,
    ) as TransferCheckout;
  async function send(
    s: Shop,
    student: Student,
    reference: string,
    change: Record<string, string> = {},
  ) {
    const fields = {
      kind: 'BOOK',
      targetId: s.id,
      accountId: s.account.id,
      pricePiasters: '30000',
      reference,
      sender: '01012345678',
      ...change,
    };
    let req = http.post(`/api/v1/learn/t/${s.slug}/payments`).set(as(student.token));
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return req.attach('receipt', await picture(reference), 'r.png');
  }
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });
  const told = async (student: Student) =>
    ok(await http.get('/api/v1/me/notifications').set(as(student.token)), 200) as
      NotificationItem[] | { items: NotificationItem[] };
  const files = async (s: Shop) =>
    Number(
      (
        await owner.pool.query<{ n: string }>(
          `select count(*) as n from media_assets
           where workspace_id = $1 and kind = 'DOCUMENT' and deleted_at is null
             and id not in (select sample_asset_id from books where sample_asset_id is not null)`,
          [s.workspaceId],
        )
      ).rows[0].n,
    );

  it('gives a new edition to those who hold the book, and lets the old file go', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    ok(await give(s, student), 201);
    expect((await shelf(student)).edition).toBeNull();

    const book = await release(s, 7, true, { label: '2027', changes: 'New exercises' });
    expect(book).toMatchObject({ edition: 2, pageCount: 7 });
    expect(book.editions).toMatchObject([
      {
        number: 2,
        label: '2027',
        changes: 'New exercises',
        pageCount: 7,
        givenToHolders: true,
        readers: 1,
        hasFile: true,
      },
      { number: 1, label: null, pageCount: 5, givenToHolders: false, readers: 0, hasFile: false },
    ]);
    expect(await reads(s, student)).toBe(7);
    expect((await shelf(student)).edition).toEqual({ number: 2, label: '2027', newer: false });
    expect(JSON.stringify(await told(student))).toContain('BOOK_EDITION');
    expect(await files(s)).toBe(1);
    refused(
      await http.get(`${api}/books/${s.id}/editions/1/file-url`).set(s.headers),
      404,
      'MEDIA_NOT_FOUND',
    );
    refused(await give(s, student), 409, 'ACCESS_EXISTS');

    const shown = ok(
      await http.get(`/api/v1/public/teachers/${s.slug}/books/${s.id}`),
      200,
    ) as PublicBook;
    expect(shown.edition).toEqual({ number: 2, label: '2027', changes: 'New exercises' });

    // Replacing the file is a correction of the same edition.
    const fixed = (await uploadFile(s.headers, s.id, await pdf(6))).body.data as BookDetail;
    expect(fixed).toMatchObject({ edition: 2, editions: [{ number: 2, pageCount: 6 }, {}] });
    expect(await reads(s, student)).toBe(6);
  });

  it('leaves holders on theirs until they pay again, though theirs never ends', async () => {
    const s = await shop();
    const [old, fresh] = [await signUp('STUDENT'), await signUp('STUDENT')];
    ok(await give(s, old), 201);
    expect((await checkout(s, old)).state).toBe('HELD');

    const book = await release(s, 8, false);
    expect(book.editions).toMatchObject([
      { number: 2, readers: 0 },
      { number: 1, readers: 1, hasFile: true },
    ]);
    ok(await give(s, fresh), 201);
    expect([await reads(s, old), await reads(s, fresh)]).toEqual([5, 8]);
    expect(await pagesOf(s.headers, s.id, 1)).toBe(5);
    expect(await files(s)).toBe(2);
    expect((await shelf(old)).edition).toEqual({ number: 1, label: null, newer: true });
    expect(JSON.stringify(await told(old))).not.toContain('BOOK_EDITION');
    const holding = async (student: Student) =>
      ok(
        await http.get(`/api/v1/learn/t/${s.slug}/books/${s.id}/access`).set(as(student.token)),
        200,
      );
    expect(await holding(old)).toEqual({ endsOn: null, newEdition: true });
    expect(await holding(fresh)).toEqual({ endsOn: null, newEdition: false });

    // The place kept fits the edition read.
    await http
      .put(`/api/v1/learn/t/${s.slug}/books/${s.id}/position`)
      .set(as(old.token))
      .send({ page: 8 })
      .expect(204);
    expect((await shelf(old)).reading).toEqual({ page: 5, pages: 5 });

    expect(await checkout(s, old)).toMatchObject({ state: 'OPEN', newEdition: true });
    expect((await checkout(s, fresh)).state).toBe('HELD');
    refused(await send(s, fresh, '700001'), 409, 'PAYMENT_ADDS_NOTHING');
    const payment = ok(await send(s, old, '700002'), 201) as StudentPayment;
    expect(await reads(s, old)).toBe(5);
    ok(await approve(s, payment), 200);
    expect(await reads(s, old)).toBe(8);
    expect((await checkout(s, old)).state).toBe('HELD');
  });

  it('takes a code or the teacher giving it, and refuses parts of a price', async () => {
    const s = await shop({ installments: { count: 2, everyDays: 30 } });
    const [byCode, byHand, latest] = [
      await signUp('STUDENT'),
      await signUp('STUDENT'),
      await signUp('STUDENT'),
    ];
    for (const student of [byCode, byHand, latest]) ok(await give(s, student), 201);
    await release(s, 8, false);

    const offer = await checkout(s, byCode);
    expect(offer).toMatchObject({ state: 'OPEN', newEdition: true });
    expect(offer.price?.installments).toBeUndefined();
    refused(
      await send(s, byCode, '710001', {
        pricePiasters: '15000',
        installmentNo: '1',
        installmentCount: '2',
        installmentDays: '30',
      }),
      409,
      'PAYMENT_ADDS_NOTHING',
    );

    const batch = ok(
      await http
        .post(`${api}/code-batches`)
        .set(s.headers)
        .send({
          target: { kind: 'BOOK', id: s.id },
          count: 2,
          label: 'Second edition',
          access: { kind: 'FOREVER' },
          redeemBy: null,
        }),
      201,
    ) as CodeBatch;
    const { codes } = ok(
      await http.get(`${api}/code-batches/${batch.id}/export`).set(s.headers),
      200,
    ) as CodeExport;
    const redeem = (code: string) =>
      http.post('/api/v1/access-codes/redeem').set(as(byCode.token)).send({ code });
    ok(await redeem(codes[0].code), 200);
    expect(await reads(s, byCode)).toBe(8);
    expect((await redeem(codes[1].code)).status).toBe(409);

    ok(await give(s, byHand), 201);
    expect(await reads(s, byHand)).toBe(8);

    // A third one: each stays where they are, and the team sees who reads what.
    const third = await release(s, 9, false);
    expect(third.editions.map((e) => [e.number, e.readers, e.hasFile])).toEqual([
      [3, 0, true],
      [2, 2, true],
      [1, 1, true],
    ]);
    expect([await reads(s, latest), await reads(s, byCode)]).toEqual([5, 8]);

    // Given later, to all at once and for good.
    const path = `${api}/books/${s.id}/editions/give`;
    refused(
      await http
        .post(path)
        .set(s.headers)
        .send({ version: third.version - 1 }),
      409,
      'VERSION_CONFLICT',
    );
    const given = ok(
      await http.post(path).set(s.headers).send({ version: third.version }),
      200,
    ) as BookDetail;
    expect(given.editions.map((e) => [e.number, e.readers, e.hasFile])).toEqual([
      [3, 3, true],
      [2, 0, false],
      [1, 0, false],
    ]);
    expect([await reads(s, latest), await reads(s, byCode)]).toEqual([9, 9]);
    expect(await files(s)).toBe(1);
    expect(JSON.stringify(await told(latest))).toContain('BOOK_EDITION');
    refused(
      await http.post(path).set(s.headers).send({ version: given.version }),
      409,
      'BOOK_EDITION_GIVEN',
    );
  });

  it('keeps a student paying in parts on the edition they started with', async () => {
    const s = await shop({
      access: { kind: 'DAYS', days: 200 },
      installments: { count: 2, everyDays: 30 },
    });
    const student = await signUp('STUDENT');
    const part = (no: number) => ({
      pricePiasters: '15000',
      installmentNo: String(no),
      installmentCount: '2',
      installmentDays: '30',
    });
    const first = ok(await send(s, student, '720001', part(1)), 201) as StudentPayment;
    ok(await approve(s, first), 200);
    await release(s, 8, false);
    expect(await reads(s, student)).toBe(5);
    const second = await send(s, student, '720002', part(2));
    ok(await approve(s, ok(second, 201) as StudentPayment), 200);
    expect(await reads(s, student)).toBe(5);
    expect((await shelf(student)).edition).toMatchObject({ number: 1, newer: true });
  });

  it('needs a first file, says who gets it, and stays in its workspace', async () => {
    const s = await shop();
    const other = await teacherWorkspace();
    const draft = await newBook(other.headers);
    const early = await uploadFile(
      other.headers,
      draft.id,
      await pdf(2),
      { giveToHolders: true },
      409,
    );
    expect(early.body.code).toBe('BOOK_NO_FILE');
    await uploadFile(s.headers, s.id, await pdf(2), { label: 'x' } as never, 400);

    // Nobody holds it: the old file has no reader to be kept for.
    const book = await release(s, 6, false);
    expect(book.editions[1]).toMatchObject({ number: 1, hasFile: false });
    expect(await files(s)).toBe(1);

    await http
      .post(`${api}/books/${s.id}/editions/give`)
      .set(other.headers)
      .send({ version: book.version })
      .expect(404);
    await http.get(`${api}/books/${s.id}/editions/1/file-url`).set(other.headers).expect(404);
    await http.delete(`${api}/books/${s.id}`).set(s.headers).expect(204);
    const left = await owner.pool.query(
      `select file_asset_id from book_editions where book_id = $1 and file_asset_id is not null`,
      [s.id],
    );
    expect(left.rowCount).toBe(0);
    expect(await files(s)).toBe(0);
  });
});
