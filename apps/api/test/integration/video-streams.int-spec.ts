import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { BunnyStream } from '../../src/common/video/bunny-stream.js';
import { DatabaseService } from '../../src/database/database.service.js';
import {
  MEDIA_STORAGE,
  type MediaStorage,
} from '../../src/modules/content/application/media-storage.port.js';
import { VideoStreams } from '../../src/modules/content/application/video-streams.js';
import { VideoStreamRepository } from '../../src/modules/content/infrastructure/video-stream.repository.js';
import { VideoSender } from '../../src/worker/video-sender.js';
import { connect, type TestDatabase } from './database-helpers.js';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-videos-'));
/** Over one piece of what the worker reads at a time. */
const VIDEO = Buffer.alloc(2_500_000, 'video');

interface Kept {
  title: string;
  status: number;
  length: number;
  bytes: Buffer;
  originalHash: string | null;
}

/** Videos go to the video service and play from there once it has made them (M12.3c, D126). */
describe('videos at the video service', () => {
  let app: INestApplication<App>;
  let owner: TestDatabase;
  /** Answers as Bunny Stream does. */
  let bunny: Server;
  const there = new Map<string, Kept>();
  let uploads: 'ok' | 'refused' = 'ok';
  let sender: VideoSender;
  let workspaceId: string;
  let teacherId: string;

  beforeAll(async () => {
    bunny = createServer((req, res) => {
      const say = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      };
      const parts: Buffer[] = [];
      req.on('data', (part: Buffer) => parts.push(part));
      req.on('end', () => {
        const body = Buffer.concat(parts);
        if (req.headers['accesskey'] !== 'api-key') return say(401, {});
        const id = /^\/library\/42\/videos(?:\/([0-9a-f-]{36}))?$/.exec(req.url ?? '')?.[1];
        if (req.method === 'POST') {
          const guid = randomUUID();
          const { title } = JSON.parse(body.toString()) as { title: string };
          there.set(guid, { title, status: 0, length: 0, bytes: body, originalHash: null });
          return say(200, { guid });
        }
        const video = id && there.get(id);
        if (!video) return say(404, {});
        if (req.method === 'DELETE') there.delete(id);
        if (req.method === 'PUT') {
          if (uploads === 'refused') return say(500, {});
          expect(req.headers['content-length']).toBe(String(body.length));
          Object.assign(video, { bytes: body, status: 3 });
        }
        return say(200, { ...video, bytes: undefined });
      });
    });
    await new Promise<void>((done) => bunny.listen(0, '127.0.0.1', done));
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      MEDIA_STORAGE_DIR: mediaDir,
      BUNNY_STREAM_LIBRARY_ID: '42',
      BUNNY_STREAM_API_KEY: 'api-key',
      BUNNY_STREAM_HOST: 'vz-test.b-cdn.net',
      BUNNY_STREAM_TOKEN_KEY: 'token-key',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    owner = connect(inject('ownerDatabaseUrl'));
    sender = new VideoSender(
      app.get(DatabaseService),
      app.get(VideoStreamRepository),
      app.get<MediaStorage>(MEDIA_STORAGE),
      new BunnyStream({
        libraryId: '42',
        apiKey: 'api-key',
        host: 'vz-test.b-cdn.net',
        tokenKey: 'token-key',
        api: `http://127.0.0.1:${(bunny.address() as AddressInfo).port}`,
      }),
    );
    // Other tests leave videos behind that have no file.
    await owner.pool.query(`update media_assets set deleted_at = now() where deleted_at is null`);
    teacherId = await newId(
      `insert into users (full_name, email, password_hash) values ('T', $1, 'x') returning id`,
      [`videos.${randomUUID()}@example.com`],
    );
    workspaceId = await newId(
      `insert into workspaces (type, name, slug, status, owner_user_id)
       values ('TEACHER', 'Videos', $1, 'ACTIVE', $2) returning id`,
      [`videos-${randomUUID().slice(0, 8)}`, teacherId],
    );
  });

  afterAll(async () => {
    for (const key of ['LIBRARY_ID', 'API_KEY', 'HOST', 'TOKEN_KEY']) {
      delete process.env[`BUNNY_STREAM_${key}`];
    }
    await app.close();
    await owner.pool.end();
    await new Promise((done) => bunny.close(done));
    rmSync(mediaDir, { recursive: true, force: true });
  });

  const newId = async (query: string, values: unknown[]) =>
    (await owner.pool.query<{ id: string }>(query, values)).rows[0].id;
  /** A video that arrived and was checked, 60 seconds long. */
  const newVideo = async () => {
    const ref = `${workspaceId}/${randomUUID()}`;
    await app.get<MediaStorage>(MEDIA_STORAGE).write(ref, VIDEO);
    return newId(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name,
         content_type, size_bytes, duration_seconds, created_by_user_id, ready_at)
       values ($1, 'VIDEO', 'READY', 'LOCAL', $2, 'lesson.mp4', 'video/mp4', $3, 60, $4, now())
       returning id`,
      [workspaceId, ref, VIDEO.length, teacherId],
    );
  };
  const rowOf = async (id: string) =>
    (
      await owner.pool.query<{ state: string; video_id: string | null }>(
        `select state, video_id from video_streams where media_asset_id = $1`,
        [id],
      )
    ).rows[0];
  const addressOf = (id: string, as = workspaceId) =>
    app.get(DatabaseService).transaction((tx) => app.get(VideoStreams).addressOf(tx, id, 600), {
      workspaceId: as,
      userId: teacherId,
    });
  const finish = (id: string, how: Partial<Kept> = {}) => {
    const video = [...there.values()].find((kept) => kept.title === id)!;
    const originalHash = createHash('sha256').update(video.bytes).digest('hex').toUpperCase();
    Object.assign(video, { status: 4, length: 61, originalHash, ...how });
  };

  it('sends a video, and plays it from there only once it is made', async () => {
    const id = await newVideo();
    await sender.run();
    const { state, video_id: videoId } = await rowOf(id);
    expect(state).toBe('ENCODING');
    expect(there.get(videoId!)?.bytes.equals(VIDEO)).toBe(true);
    expect(await addressOf(id)).toBeNull();

    finish(id);
    await sender.run();
    expect(await addressOf(id)).toMatch(
      new RegExp(`^https://vz-test\\.b-cdn\\.net/bcdn_token=HS256-.+/${videoId}/playlist\\.m3u8$`),
    );
    // Another workspace is told nothing of it.
    expect(await addressOf(id, randomUUID())).toBeNull();

    await owner.pool.query(`update media_assets set deleted_at = now() where id = $1`, [id]);
    await sender.run();
    expect(there.has(videoId!)).toBe(false);
    expect(await rowOf(id)).toBeUndefined();
  });

  it('sends a video again when its copy is no good, and leaves it after three', async () => {
    const id = await newVideo();
    await sender.run();
    finish(id, { originalHash: 'another' });
    await sender.run();
    expect((await rowOf(id)).state).toBe('ENCODING');
    finish(id, { length: 20 });
    await sender.run();
    finish(id, { status: 5 });
    await sender.run();
    expect(await rowOf(id)).toEqual({ state: 'FAILED', video_id: null });
    expect(there.size).toBe(0);
    expect(await addressOf(id)).toBeNull();
  });

  it('leaves no half video behind when sending was cut short', async () => {
    const id = await newVideo();
    uploads = 'refused';
    await expect(sender.run()).rejects.toThrow(id);
    const half = (await rowOf(id)).video_id!;
    expect(there.has(half)).toBe(true);
    uploads = 'ok';
    await sender.run();
    expect(there.has(half)).toBe(false);
    expect(there.size).toBe(1);
    expect((await rowOf(id)).state).toBe('ENCODING');
  });

  it('sends the others when one cannot be read', async () => {
    const bad = await newVideo();
    await owner.pool.query(`update media_assets set provider_ref = 'x' where id = $1`, [bad]);
    const good = await newVideo();
    await owner.pool.query(`update media_assets set ready_at = '2020-01-01' where id = $1`, [good]);
    await expect(sender.run()).rejects.toThrow(bad);
    expect((await rowOf(good)).state).toBe('ENCODING');
  });

  it('lets only the worker write', async () => {
    const id = await newVideo();
    const save = app.get(DatabaseService).transaction(
      (tx) =>
        app.get(VideoStreamRepository).save(tx, {
          mediaAssetId: id,
          workspaceId,
          state: 'READY',
          videoId: randomUUID(),
        }),
      { workspaceId, userId: teacherId },
    );
    await expect(save).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
  });
});
