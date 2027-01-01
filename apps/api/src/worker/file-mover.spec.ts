import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemoryDisk } from '@nestjs/storage';
import { Controller, Get, type INestApplication, Param, Req, Res } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import type { App } from 'supertest/types.js';
import request from 'supertest';
import { KeptFiles } from '../common/storage/kept-files.js';
import type { Env } from '../config/env.js';
import { FileMover } from './file-mover.js';

const HOUR = 3_600_000;
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8');

describe('files that move to the far storage', () => {
  let dir: string;
  let env: Env;
  let far: InMemoryDisk;
  let media: KeptFiles;
  let photos: KeptFiles;
  const workspace = randomUUID();
  const ref = () => `${workspace}/${randomUUID()}`;
  const age = (path: string, hours: number) => {
    const at = new Date(Date.now() - hours * HOUR);
    return utimes(path, at, at);
  };
  const onDisk = (path: string) => stat(path).then(Boolean, () => false);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kept-files-'));
    env = { MEDIA_STORAGE_DIR: dir } as Env;
    far = new InMemoryDisk();
    media = new KeptFiles(env, 'media', far);
    photos = new KeptFiles(env, 'photos', far);
  });
  afterEach(() => rm(dir, { recursive: true }));

  it('go after a day, and read the same from there', async () => {
    const [old, fresh, photo] = [ref(), ref(), `${ref()}.png`];
    await media.write(old, Buffer.from('0123456789'));
    await media.write(fresh, Buffer.from('new'));
    await photos.write(photo, Buffer.from('picture'));
    await age(media.pathOf(old), 26);
    await age(media.pathOf(fresh), 24);
    await age(photos.pathOf(photo), 26);

    expect(await new FileMover(env, far).run()).toBe(2);
    expect(far.keys().sort()).toEqual([`media/${old}`, `public/${photo}`].sort());
    expect(await onDisk(media.pathOf(old))).toBe(false);
    expect(await onDisk(media.pathOf(fresh))).toBe(true);

    expect(await media.size(old)).toBe(10);
    expect(text(await media.read(old, 2, 3))).toBe('234');
    expect(text(await media.read(old, 8, 100))).toBe('89');
    expect((await media.read(old, 50, 5)).length).toBe(0);
    expect(text(await photos.read(photo, 0, 7))).toBe('picture');
    expect(await media.size(ref())).toBe(0);
  });

  it('leave alone what is not a file of ours', async () => {
    await mkdir(join(dir, 'other'), { recursive: true });
    await writeFile(join(dir, 'other', 'notes.txt'), 'x');
    await age(join(dir, 'other', 'notes.txt'), 90);
    expect(await new FileMover(env, far).run()).toBe(0);
    expect(await readFile(join(dir, 'other', 'notes.txt'), 'utf8')).toBe('x');
  });

  it('stay when the copy is not the same, or the storage is down', async () => {
    const one = ref();
    await media.write(one, Buffer.from('whole file'));
    await age(media.pathOf(one), 30);
    const put = far.put.bind(far);
    vi.spyOn(far, 'put').mockImplementationOnce((key) => put(key, Buffer.from('half')));
    await expect(new FileMover(env, far).run()).rejects.toThrow('did not move: 1');
    vi.spyOn(far, 'put').mockRejectedValueOnce(new Error('down'));
    await expect(new FileMover(env, far).run()).rejects.toThrow('did not move: 1');
    expect(text(await media.read(one, 0, 20))).toBe('whole file');
    expect(far.keys()).toEqual([]);
  });

  it('are not brought back by a move when deleted during it', async () => {
    const one = ref();
    await media.write(one, Buffer.from('gone'));
    await age(media.pathOf(one), 30);
    const get = far.get.bind(far);
    vi.spyOn(far, 'get').mockImplementationOnce(async (...args) => {
      const file = await get(...args);
      await media.remove(one);
      return file;
    });
    expect(await new FileMover(env, far).run()).toBe(0);
    expect(far.keys()).toEqual([]);
  });

  it('are deleted wherever they are, and with no far storage nothing moves', async () => {
    const one = ref();
    await far.put(`media/${one}`, Buffer.from('x'));
    await media.remove(one);
    expect(far.keys()).toEqual([]);
    await media.write(one, Buffer.from('x'));
    await age(media.pathOf(one), 90);
    expect(await new FileMover(env, null).run()).toBe(0);
    expect(await new KeptFiles(env, 'media', null).size(one)).toBe(1);
  });

  describe('sent to a browser', () => {
    let app: INestApplication<App>;
    beforeEach(async () => {
      @Controller()
      class Files {
        @Get(':folder/:name')
        file(
          @Param('folder') folder: string,
          @Param('name') name: string,
          @Req() req: Request,
          @Res() res: Response,
        ) {
          return media.send(`${folder}/${name}`, req, res, {
            contentType: 'application/pdf',
            fileName: 'درس.pdf',
            cacheControl: 'private, max-age=3600',
          });
        }
      }
      const moduleRef = await Test.createTestingModule({ controllers: [Files] }).compile();
      app = await moduleRef.createNestApplication<INestApplication<App>>().init();
    });
    afterEach(() => app.close());

    it('whole, in parts, or not at all', async () => {
      const one = ref();
      await far.put(`media/${one}`, Buffer.from('0123456789'), {
        contentType: 'application/octet-stream',
      });
      const whole = await request(app.getHttpServer()).get(`/${one}`).buffer(true).expect(200);
      expect(whole.headers).toMatchObject({
        'content-type': 'application/pdf',
        'content-length': '10',
        'cache-control': 'private, max-age=3600',
        'accept-ranges': 'bytes',
      });
      expect(whole.headers['content-disposition']).toMatch(/^inline;.*filename\*=/);
      const part = await request(app.getHttpServer())
        .get(`/${one}`)
        .set('Range', 'bytes=2-4')
        .expect(206);
      expect(part.headers['content-range']).toBe('bytes 2-4/10');
      expect(part.headers['content-length']).toBe('3');
      await request(app.getHttpServer()).get(`/${one}`).set('Range', 'bytes=50-').expect(416);
      await request(app.getHttpServer())
        .get(`/${one}`)
        .set('If-None-Match', whole.headers['etag'])
        .expect(304);
      await request(app.getHttpServer()).get(`/${ref()}`).expect(404);
    });
  });
});
