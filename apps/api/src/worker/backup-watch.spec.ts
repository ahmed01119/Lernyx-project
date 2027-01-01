import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEPT_FOR } from '@edu/shared';
import type { MailMessage } from '../common/mail/mail-sender.js';
import type { Env } from '../config/env.js';
import type { RedisService } from '../redis/redis.service.js';
import { Alerts } from './alerts.js';
import { backupProblems, type BackupState, BackupWatch } from './backup-watch.js';

const HOUR = 3_600_000;
const now = new Date('2027-01-10T08:00:00Z');
const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
const none = { copy: null, closures: null, drill: null };
const well: BackupState = { copy: ago(5), drill: ago(24 * 20), failed: none };

describe('what is wrong with the backups', () => {
  it('nothing, after a copy last night and a trial this month', () => {
    expect(backupProblems(well, now)).toEqual([]);
  });

  it('a copy that is late, or was never made', () => {
    expect(backupProblems({ ...well, copy: ago(27) }, now)).toEqual(['NO_COPY']);
    expect(backupProblems({ copy: null, drill: null, failed: none }, now)).toEqual(['NO_COPY']);
  });

  it('a copy that failed, at once and only once', () => {
    const failed = { ...none, copy: ago(1) };
    expect(backupProblems({ ...well, failed }, now)).toEqual(['COPY_FAILED']);
    expect(backupProblems({ ...well, copy: ago(40), failed }, now)).toEqual(['COPY_FAILED']);
  });

  it('a trial restore that failed or is overdue, and a list that was not kept', () => {
    expect(backupProblems({ ...well, drill: ago(24 * 34) }, now)).toEqual(['NO_DRILL']);
    expect(backupProblems({ ...well, drill: null }, now)).toEqual(['NO_DRILL']);
    expect(
      backupProblems({ ...well, failed: { copy: null, closures: ago(1), drill: ago(1) } }, now),
    ).toEqual(['CLOSURES_FAILED', 'DRILL_FAILED']);
  });
});

describe('telling somebody', () => {
  let dir: string;
  let sent: MailMessage[];
  let broken: boolean;
  const keys = new Set<string>();
  const redis = {
    client: {
      set: (key: string) => Promise.resolve(keys.has(key) ? null : (keys.add(key), 'OK')),
      del: (...gone: string[]) => Promise.resolve(gone.forEach((key) => keys.delete(key))),
    },
  } as unknown as RedisService;
  const watch = (changes: Partial<Env> = {}) => {
    const env = {
      ALERT_EMAIL: 'ops@example.com',
      BACKUP_STATE_DIR: dir,
      APP_URL: 'https://x.example',
      ...changes,
    } as Env;
    const mail = {
      send: (message: MailMessage) => {
        if (broken) return Promise.reject(new Error('mail is down'));
        sent.push(message);
        return Promise.resolve();
      },
    };
    return new BackupWatch(env, new Alerts(env, mail, redis));
  };
  const note = (name: string, at: Date) =>
    writeFile(join(dir, name), `${Math.floor(at.getTime() / 1000)}\n`);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backup-watch-'));
    sent = [];
    broken = false;
    keys.clear();
  });
  afterEach(() => rm(dir, { recursive: true }));

  it('reads what the backup service wrote, and writes once a day', async () => {
    await note('last-copy', ago(30));
    await note('last-drill', ago(48));
    expect(await watch().run(now)).toBe(1);
    expect(sent[0]).toMatchObject({ to: 'ops@example.com' });
    expect(sent[0]?.text).toContain('26 ساعة');
    expect(await watch().run(now)).toBe(0);
  });

  it('says nothing when all is well, or when nobody is to be told', async () => {
    await note('last-copy', ago(5));
    await note('last-drill', ago(48));
    expect(await watch().run(now)).toBe(0);
    await note('last-copy', ago(50));
    expect(await watch({ ALERT_EMAIL: undefined }).run(now)).toBe(0);
    expect(await watch({ BACKUP_STATE_DIR: undefined }).run(now)).toBe(0);
  });

  it('gives a new server time for its first copy', async () => {
    expect(await watch().run(new Date())).toBe(0);
    expect(await watch().run(new Date(Date.now() + HOUR))).toBe(1);
  });

  it('tries again when the email did not go', async () => {
    await note('failed-copy', ago(1));
    broken = true;
    await expect(watch().run(now)).rejects.toThrow('mail is down');
    broken = false;
    expect(await watch().run(now)).toBe(1);
  });
});

it('copies are kept for as long as the privacy policy says', async () => {
  const script = await readFile(
    join(import.meta.dirname, '../../../../infra/backup/backup.sh'),
    'utf8',
  );
  expect(script).toContain(`KEEP_DAYS=${KEPT_FOR.backupDays}\n`);
});
