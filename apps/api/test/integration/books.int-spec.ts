import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  BookDetail,
  BookReading,
  BookSummary,
  CourseDetail,
  PublicBook,
  PublicCourse,
  PublicTeacher,
  UploadTicket,
  LibraryItem,
} from '@edu/shared';
import { PDFDocument } from 'pdf-lib';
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-book-'));

// Books over HTTP (M1.6a): the PDF and its pages, sample pages cut by the server, cover, publishing.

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
  id: `book-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('books', () => {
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
    const identifier = `user${n}.book@example.com`;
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
    const slug = `book-teacher-${next()}`;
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
  const png = () => {
    const bytes = Buffer.alloc(200, 0);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    return bytes;
  };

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
      .expect(status);
  }

  /** Pages of a file the team opens. */
  async function pagesAt(headers: Record<string, string>, bookId: string, part: string) {
    const { url } = (
      await http.get(`${api}/books/${bookId}/file-url?part=${part}`).set(headers).expect(200)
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

  it('reads the PDF, cuts the sample pages, and publishes only with a file', async () => {
    const { headers } = await teacherWorkspace();
    const book = await newBook(headers);
    expect(book).toMatchObject({ status: 'DRAFT', hasFile: false, samplePages: 0, file: null });

    const early = await http
      .post(`${api}/books/${book.id}/publish`)
      .set(headers)
      .send({ version: book.version })
      .expect(409);
    expect(early.body.code).toBe('BOOK_NO_FILE');

    const withSample = (
      await http
        .put(`${api}/books/${book.id}`)
        .set(headers)
        .send({ version: book.version, samplePages: 3, alsoPrinted: true })
        .expect(200)
    ).body.data as BookDetail;
    expect(withSample).toMatchObject({ samplePages: 3, alsoPrinted: true, sample: null });

    const done = (await uploadFile(headers, book.id, await pdf(12))).body.data as BookDetail;
    expect(done).toMatchObject({ pageCount: 12, hasFile: true, uploading: false });
    expect(done.sample).not.toBeNull();
    expect(await pagesAt(headers, book.id, 'file')).toBe(12);
    expect(await pagesAt(headers, book.id, 'sample')).toBe(3);

    // A new number of sample pages cuts them again; none removes the sample.
    let current = (
      await http
        .put(`${api}/books/${book.id}`)
        .set(headers)
        .send({ version: done.version, samplePages: 5 })
        .expect(200)
    ).body.data as BookDetail;
    expect(await pagesAt(headers, book.id, 'sample')).toBe(5);
    current = (
      await http
        .put(`${api}/books/${book.id}`)
        .set(headers)
        .send({ version: current.version, samplePages: 0 })
        .expect(200)
    ).body.data as BookDetail;
    expect(current.sample).toBeNull();

    // Not a PDF it can read: refused, the current file stays.
    const fake = Buffer.alloc(3000, 0x20);
    fake.write('%PDF-1.7\n', 0);
    const refused = await uploadFile(headers, book.id, fake, 422);
    expect(refused.body.code).toBe('BOOK_FILE_INVALID');
    const after = (await http.get(`${api}/books/${book.id}`).set(headers).expect(200)).body
      .data as BookDetail;
    expect(after).toMatchObject({ pageCount: 12, uploading: false });

    // The book's file cannot be removed as if it were a lesson's.
    await http.delete(`${api}/media/${after.file!.id}`).set(headers).expect(404);

    const published = (
      await http
        .post(`${api}/books/${book.id}/publish`)
        .set(headers)
        .send({ version: after.version })
        .expect(200)
    ).body.data as BookDetail;
    expect(published.status).toBe('PUBLISHED');
    const archived = (
      await http
        .post(`${api}/books/${book.id}/archive`)
        .set(headers)
        .send({ version: published.version })
        .expect(200)
    ).body.data as BookDetail;
    expect(archived.status).toBe('ARCHIVED');
    await http
      .post(`${api}/books/${book.id}/archive`)
      .set(headers)
      .send({ version: archived.version })
      .expect(409);
  });

  it('links courses, keeps a cover, removes the book with its files, and stays private', async () => {
    const { headers } = await teacherWorkspace();
    const course = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const book = await newBook(headers);

    const linked = (
      await http
        .put(`${api}/books/${book.id}`)
        .set(headers)
        .send({ version: book.version, courseIds: [course.id] })
        .expect(200)
    ).body.data as BookDetail;
    expect(linked.courses).toEqual([{ id: course.id, title: 'Physics' }]);

    const other = await teacherWorkspace();
    const strange = await http
      .put(`${api}/books/${book.id}`)
      .set(headers)
      .send({ version: linked.version, courseIds: [(await newBook(other.headers)).id] })
      .expect(400);
    expect(strange.body.errors).toEqual([{ field: 'courseIds', code: 'INVALID' }]);
    await http.get(`${api}/books/${book.id}`).set(other.headers).expect(404);

    const covered = (
      await http
        .put(`${api}/books/${book.id}/cover`)
        .set(headers)
        .set('Content-Type', 'image/png')
        .send(png())
        .expect(200)
    ).body.data as BookDetail;
    expect(covered.coverUrl).toMatch(/^\/api\/v1\/public\/photos\//);
    await http.get(covered.coverUrl!).expect(200);

    await uploadFile(headers, book.id, await pdf(4));
    const list = (await http.get(`${api}/books`).set(headers).expect(200)).body
      .data as BookSummary[];
    expect(list.map((b) => b.id)).toEqual([book.id]);

    const assets = await owner.pool.query(`select file_asset_id from books where id = $1`, [
      book.id,
    ]);
    await http.delete(`${api}/books/${book.id}`).set(headers).expect(204);
    await http.get(`${api}/books/${book.id}`).set(headers).expect(404);
    const gone = await owner.pool.query(`select deleted_at from media_assets where id = $1`, [
      assets.rows[0].file_asset_id,
    ]);
    expect(gone.rows[0].deleted_at).not.toBeNull();
    const audit = await owner.pool.query(
      `select action from audit_logs where entity_id = $1 order by occurred_at, id`,
      [book.id],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'content.book.create',
      'content.book.update',
      'content.book.cover',
      'content.book.file',
      'content.book.delete',
    ]);
  });

  it('shows published books on the public pages, with a sample anyone can open', async () => {
    const { headers, slug } = await teacherWorkspace();
    const pub = `/api/v1/public/teachers/${slug}`;
    const course = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    // Made live directly: publishing a course is covered elsewhere.
    await owner.pool.query(
      `update courses set status = 'PUBLISHED', publish_at = now() where id = $1`,
      [course.id],
    );
    const hidden = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Draft course', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const book = await newBook(headers);
    await uploadFile(headers, book.id, await pdf(6));
    let current = (await http.get(`${api}/books/${book.id}`).set(headers).expect(200)).body
      .data as BookDetail;
    current = (
      await http
        .put(`${api}/books/${book.id}`)
        .set(headers)
        .send({
          version: current.version,
          samplePages: 2,
          alsoPrinted: true,
          courseIds: [course.id, hidden.id],
        })
        .expect(200)
    ).body.data as BookDetail;

    // A draft shows nowhere, and its sample does not open.
    expect(((await http.get(pub).expect(200)).body.data as PublicTeacher).books).toEqual([]);
    await http.get(`${pub}/books/${book.id}`).expect(404);
    await http.get(`${pub}/books/${book.id}/sample`).expect(404);

    await http
      .post(`${api}/books/${book.id}/publish`)
      .set(headers)
      .send({ version: current.version })
      .expect(200);

    const teacher = (await http.get(pub).expect(200)).body.data as PublicTeacher;
    expect(teacher.books).toHaveLength(1);
    expect(teacher.books[0]).toMatchObject({
      id: book.id,
      title: 'Physics notes',
      pageCount: 6,
      samplePages: 2,
      alsoPrinted: true,
      coverUrl: null,
    });
    const page = (await http.get(`${pub}/books/${book.id}`).expect(200)).body.data as PublicBook;
    expect(page.description).toBe('Chapter one');
    // Only the live course is listed.
    expect(page.courses).toEqual([{ id: course.id, title: 'Physics' }]);
    expect(page.teacher.slug).toBe(slug);
    const coursePage = (await http.get(`${pub}/courses/${course.id}`).expect(200)).body
      .data as PublicCourse;
    expect(coursePage.books.map((b) => b.id)).toEqual([book.id]);

    // The sample opens without signing in: sent on to a signed address with two pages.
    const sent = await http.get(`${pub}/books/${book.id}/sample`).expect(302);
    const sample = await http
      .get(sent.headers['location'])
      .expect(200)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect((await PDFDocument.load(sample.body as Buffer)).getPageCount()).toBe(2);

    // Archived: gone from the public pages again.
    const live = (await http.get(`${api}/books/${book.id}`).set(headers).expect(200)).body
      .data as BookDetail;
    await http
      .post(`${api}/books/${book.id}/archive`)
      .set(headers)
      .send({ version: live.version })
      .expect(200);
    expect(((await http.get(pub).expect(200)).body.data as PublicTeacher).books).toEqual([]);
    await http.get(`${pub}/books/${book.id}/sample`).expect(404);
  });

  it('lets holders read page by page, marked with their name, and nobody else', async () => {
    const { headers, workspaceId, token } = await teacherWorkspace();
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        workspaceId,
      ])
    ).rows[0].slug;
    const book = await newBook(headers);
    const ready = (await uploadFile(headers, book.id, await pdf(5))).body.data as BookDetail;
    const student = await signUp('STUDENT');
    const me = as(student.token);
    const base = `/api/v1/learn/t/${slug}/books/${book.id}`;
    const open = (who: Record<string, string>, status = 200) =>
      http.get(`${base}/read`).set(who).expect(status);
    const page = (who: Record<string, string>, n: number, file: string, status = 200) =>
      http
        .get(`${base}/pages/${n}?file=${file}`)
        .set(who)
        .expect(status)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
    const code = (res: { body: unknown }) =>
      (JSON.parse(String(res.body)) as { code: string }).code;

    // The team previews a draft; a student does not even see it.
    expect((await open(as(token))).body.data).toMatchObject({ preview: true, page: 1 });
    await open(me, 404);
    await http
      .post(`${api}/books/${book.id}/publish`)
      .set(headers)
      .send({ version: ready.version })
      .expect(200);

    // Shown to all, read by holders only.
    expect((await open(me, 403)).body.code).toBe('BOOK_LOCKED');
    expect(code(await page(me, 1, ready.file!.id, 403))).toBe('BOOK_LOCKED');
    await http.get(`${base}/read`).expect(401);
    await http
      .post(`${api}/access`)
      .set(headers)
      .send({ identifier: student.email, target: { kind: 'BOOK', id: book.id }, endsOn: null })
      .expect(201);
    const reading = (await open(me)).body.data as BookReading;
    expect(reading).toMatchObject({ book: { id: book.id }, page: 1, preview: false });
    expect(reading.pages).toEqual(Array.from({ length: 5 }, () => [200, 300]));

    // One page at a time, never kept by the browser.
    const plain = await page(me, 2, reading.file);
    expect(plain.headers['content-type']).toBe('application/pdf');
    expect(plain.headers['cache-control']).toBe('private, no-store');
    expect((await PDFDocument.load(plain.body as Buffer)).getPageCount()).toBe(1);
    await page(me, 6, reading.file, 404);
    await page(me, 0, reading.file, 400);

    // The teacher's mark goes into the page itself.
    await http
      .put(`${api}/video-settings`)
      .set(headers)
      .send({ watermark: true, singleStream: false })
      .expect(200);
    const marked = await page(me, 2, reading.file);
    expect((marked.body as Buffer).length).toBeGreaterThan((plain.body as Buffer).length + 500);

    // The place is kept, and shows on the student's shelf.
    await http.put(`${base}/position`).set(me).send({ page: 4 }).expect(204);
    expect((await open(me)).body.data.page).toBe(4);
    const shelf = (await http.get('/api/v1/learn/library').set(me).expect(200)).body
      .data as LibraryItem[];
    expect(shelf[0]).toMatchObject({ id: book.id, reading: { page: 4, pages: 5 } });
    // The team's preview is not.
    await http.put(`${base}/position`).set(as(token)).send({ page: 3 }).expect(204);
    expect((await open(as(token))).body.data.page).toBe(1);

    // A book uploaded before pages were cut is cut when first read, once.
    await owner.pool.query(`delete from book_bundles where media_asset_id = $1`, [reading.file]);
    await Promise.all([open(me), open(me), page(me, 1, reading.file)]);
    const bundles = async () =>
      (
        await owner.pool.query<{ media_asset_id: string }>(
          `select media_asset_id from book_bundles where workspace_id = $1`,
          [workspaceId],
        )
      ).rows.map((r) => r.media_asset_id);
    expect(await bundles()).toEqual([reading.file]);
    // Not counted in the teacher's storage.
    const usage = await http.get(`${api}/media/usage`).set(headers).expect(200);
    expect(usage.body.data.usedBytes).toBe(ready.file!.sizeBytes);

    // A new file: an open reader is told, the old pages are gone, the place still fits.
    const next = (await uploadFile(headers, book.id, await pdf(3))).body.data as BookDetail;
    expect(code(await page(me, 1, reading.file, 409))).toBe('BOOK_FILE_CHANGED');
    expect((await open(me)).body.data).toMatchObject({ file: next.file!.id, page: 3 });
    expect(await bundles()).toEqual([next.file!.id]);

    // Copying the whole book quickly is stopped.
    const statuses: number[] = [];
    for (let i = 0; i < 62; i++) {
      statuses.push((await http.get(`${base}/pages/1?file=${next.file!.id}`).set(me)).status);
    }
    expect(statuses.at(-1)).toBe(429);
    await app.get(RedisService).client.flushall();

    // Archived stays with its holders; access that ended does not.
    const now = (await http.get(`${api}/books/${book.id}`).set(headers).expect(200)).body
      .data as BookDetail;
    await http
      .post(`${api}/books/${book.id}/archive`)
      .set(headers)
      .send({ version: now.version })
      .expect(200);
    await open(me);
    await owner.pool.query(
      `update access_grants set ends_on = current_date - 3 where student_user_id = $1`,
      [student.userId],
    );
    await open(me, 403);
    await page(me, 1, next.file!.id, 403);
    await http.put(`${base}/position`).set(me).send({ page: 1 }).expect(403);
  });
});
