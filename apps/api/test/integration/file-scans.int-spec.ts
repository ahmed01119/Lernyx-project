import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { requestContext } from '../../src/common/request-context/request-context.js';
import { ENV } from '../../src/config/config.module.js';
import type { Env } from '../../src/config/env.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { HandInStorage } from '../../src/modules/content/application/hand-in-storage.service.js';
import {
  MEDIA_STORAGE,
  type MediaStorage,
} from '../../src/modules/content/application/media-storage.port.js';
import { FileScanRepository } from '../../src/modules/content/infrastructure/file-scan.repository.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import { HelpPictureStore } from '../../src/modules/support/infrastructure/help-picture.store.js';
import { FileScanner } from '../../src/worker/file-scanner.js';
import { connect, type TestDatabase } from './database-helpers.js';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-scans-'));
const HARMFUL = 'harmful stand-in';

/** Files are scanned before anyone but their sender opens them (M12.3b, D126). */
describe('scanning files', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  /** Answers as ClamAV does; what it is sent ends with a length of zero. */
  let clamav: Server;
  let scanner: FileScanner;
  let workspaceId: string;
  const people = { teacher: '', student: '' };

  beforeAll(async () => {
    clamav = createServer((socket) => {
      let sent = Buffer.alloc(0);
      socket.on('error', () => undefined);
      socket.on('data', (part: Buffer) => {
        sent = Buffer.concat([sent, part]);
        if (!sent.subarray(-4).equals(Buffer.alloc(4))) return;
        socket.end(sent.includes(HARMFUL) ? 'stream: Test.Bad FOUND\0' : 'stream: OK\0');
      });
    });
    await new Promise<void>((done) => clamav.listen(0, '127.0.0.1', done));
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      MEDIA_STORAGE_DIR: mediaDir,
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: String((clamav.address() as AddressInfo).port),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    scanner = scannerWith(app.get<Env>(ENV));
    for (const who of ['teacher', 'student'] as const) {
      const { rows } = await owner.pool.query<{ id: string }>(
        `insert into users (full_name, email, password_hash) values ($1, $2, 'x') returning id`,
        [who, `${who}.scans.${randomUUID()}@example.com`],
      );
      people[who] = rows[0].id;
    }
    const { rows } = await owner.pool.query<{ id: string }>(
      `insert into workspaces (type, name, slug, status, owner_user_id)
       values ('TEACHER', 'Scans', $1, 'ACTIVE', $2) returning id`,
      [`scans-${randomUUID().slice(0, 8)}`, people.teacher],
    );
    workspaceId = rows[0].id;
  });

  afterAll(async () => {
    delete process.env['CLAMAV_HOST'];
    delete process.env['CLAMAV_PORT'];
    await app.close();
    await owner.pool.end();
    await new Promise((done) => clamav.close(done));
    rmSync(mediaDir, { recursive: true, force: true });
  });

  const scannerWith = (env: Env) =>
    new FileScanner(
      env,
      app.get(DatabaseService),
      app.get(FileScanRepository),
      app.get(Notifier),
      app.get<MediaStorage>(MEDIA_STORAGE),
    );
  const inWorkspace = { get: () => ({ workspaceId, userId: people.student }) };

  /** A file the student handed in; returns its id and key. */
  const handIn = (content: string) =>
    app.get(DatabaseService).transaction(
      (tx) =>
        app.get(HandInStorage).store(tx, {
          workspaceId,
          userId: people.student,
          fileName: 'answer.pdf',
          contentType: 'application/pdf',
          bytes: Buffer.from(content),
        }),
      inWorkspace.get(),
    );
  /** The address this person is given for a file. */
  const addressFor = (userId: string, ref: string, contentType = 'application/pdf') =>
    requestContext.run({ requestId: 'test', userId }, () =>
      app
        .get<MediaStorage>(MEDIA_STORAGE)
        .fileUrl({ ref, sizeBytes: 1, contentType, fileName: 'answer.pdf' }, 600),
    );
  const stateOf = async (ref: string) =>
    (
      await owner.pool.query<{ state: string }>(`select state from file_scans where ref = $1`, [
        ref,
      ])
    ).rows[0]?.state;

  it('opens a file for its sender at once, and for others when it is clean', async () => {
    const { ref } = await handIn('a fine answer');
    await http.get(await addressFor(people.student, ref)).expect(200);
    const teachers = await addressFor(people.teacher, ref);
    const refused = await http.get(teachers).set('Accept', 'application/json').expect(409);
    expect(refused.body.code).toBe('FILE_BEING_SCANNED');

    // Where a file is shown, so are the words.
    const tab = await http.get(teachers).set('Accept', 'text/html,*/*').expect(409);
    expect(tab.headers['content-type']).toContain('text/html');
    expect(tab.headers['cache-control']).toBe('no-store');
    expect(tab.text).toContain('نفحص هذا الملف');
    const picture = await http.get(teachers).set('Accept', 'image/avif,*/*').expect(409);
    expect(picture.headers['content-type']).toContain('image/svg+xml');

    await scanner.run();
    expect(await stateOf(ref)).toBe('CLEAN');
    await http.get(teachers).expect(200);
  });

  it('deletes a harmful file, tells its sender, and opens it for nobody', async () => {
    const { id, ref } = await handIn(`this is ${HARMFUL}`);
    await scanner.run();
    expect(await stateOf(ref)).toBe('INFECTED');
    expect(await app.get<MediaStorage>(MEDIA_STORAGE).storedBytes(ref)).toBe(0);
    for (const who of [people.student, people.teacher]) {
      await http
        .get(await addressFor(who, ref))
        .set('Accept', 'application/json')
        .expect(410);
    }
    const { rows } = await owner.pool.query<{ status: string }>(
      `select status from media_assets where id = $1`,
      [id],
    );
    expect(rows[0].status).toBe('FAILED');
    const told = await owner.pool.query<{ user_id: string; params: { file: string } }>(
      `select user_id, params from notifications where kind = 'FILE_INFECTED' and workspace_id = $1`,
      [workspaceId],
    );
    expect(told.rows).toEqual([
      { user_id: people.student, params: { workspace: 'Scans', file: 'answer.pdf' } },
    ]);
  });

  it('scans help pictures, and a file from before there was a scanner once it is opened', async () => {
    const picture = await app
      .get(DatabaseService)
      .transaction(
        (tx) =>
          app
            .get(HelpPictureStore)
            .write(tx, workspaceId, people.student, Buffer.from(`picture ${HARMFUL}`)),
        inWorkspace.get(),
      );
    const { ref: old } = await handIn('from long ago');
    await owner.pool.query(`delete from file_scans where ref = $1`, [old]);
    const address = await addressFor(people.teacher, old);
    await http.get(address).expect(409);
    await scanner.run();
    expect(await stateOf(picture)).toBe('INFECTED');
    await http.get(address).expect(200);
  });

  it('keeps files waiting while the scanner is down', async () => {
    const { ref } = await handIn('waits');
    const down = scannerWith({ ...app.get<Env>(ENV), CLAMAV_PORT: 1 });
    await expect(down.run()).rejects.toThrow();
    expect(await stateOf(ref)).toBe('WAITING');
    await http.get(await addressFor(people.teacher, ref)).expect(409);
    await scanner.run();
    expect(await stateOf(ref)).toBe('CLEAN');
  });

  it('does not let a workspace say a file is clean, nor speak of files that are not its own', async () => {
    const { ref } = await handIn('mine');
    const tell = (query: SQL) =>
      app.get(DatabaseService).transaction((tx) => tx.execute(query), inWorkspace.get());
    const changed = await tell(sql`update file_scans set state = 'CLEAN' where ref = ${ref}`);
    expect(changed.rowCount).toBe(0);
    const add = (key: string, state: string) =>
      tell(sql`insert into file_scans (ref, workspace_id, state)
        values (${key}, ${workspaceId}, ${state}::file_scan_state)`);
    await expect(add(`${workspaceId}/${randomUUID()}`, 'CLEAN')).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
    await expect(add(`${randomUUID()}/${randomUUID()}`, 'WAITING')).rejects.toMatchObject({
      cause: { message: expect.stringContaining('file_scans_own_ref') as string },
    });
  });

  it('leaves videos alone', async () => {
    const ref = `${workspaceId}/${randomUUID()}`;
    await app.get<MediaStorage>(MEDIA_STORAGE).write(ref, Buffer.from('video'));
    await http.get(await addressFor(people.teacher, ref, 'video/mp4')).expect(200);
    expect(await stateOf(ref)).toBeUndefined();
  });
});
