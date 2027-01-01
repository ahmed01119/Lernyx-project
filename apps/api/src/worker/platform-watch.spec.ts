import type { MailMessage } from '../common/mail/mail-sender.js';
import type { Env } from '../config/env.js';
import type { DatabaseService } from '../database/database.service.js';
import type { AuditLogReader } from '../modules/admin/infrastructure/audit-log.reader.js';
import type { WrongCodes } from '../modules/commerce/infrastructure/wrong-codes.js';
import type { FileScanRepository } from '../modules/content/infrastructure/file-scan.repository.js';
import type { RedisService } from '../redis/redis.service.js';
import { Alerts } from './alerts.js';
import { JobLog, lateAfter } from './job-log.js';
import { SCHEDULES } from './jobs.js';
import { atNight, PlatformWatch } from './platform-watch.js';

const HOUR = 3_600_000;
const start = new Date('2027-01-10T08:00:00Z');
const after = (hours: number) => new Date(start.getTime() + hours * HOUR);

function setup() {
  const keys = new Map<string, string>();
  const hash: Record<string, string> = {};
  const redis = {
    client: {
      set: (key: string, value: string, ...rest: unknown[]) => {
        if (rest.includes('NX') && keys.has(key)) return Promise.resolve(null);
        keys.set(key, value);
        return Promise.resolve('OK');
      },
      del: (...gone: string[]) => Promise.resolve(gone.forEach((key) => keys.delete(key))),
      hset: (_: string, name: string, at: string) => Promise.resolve((hash[name] = at)),
      hsetnx: (_: string, name: string, at: string) => Promise.resolve((hash[name] ??= at)),
      hgetall: () => Promise.resolve({ ...hash }),
    },
  } as unknown as RedisService;
  const env = {
    ALERT_EMAIL: 'ops@example.com',
    APP_URL: 'https://x.example',
    CLAMAV_HOST: 'clamav',
  } as Env;
  const sent: MailMessage[] = [];
  const mail = { send: (message: MailMessage) => Promise.resolve(void sent.push(message)) };
  const world = {
    waiting: 0,
    burst: null as Awaited<ReturnType<WrongCodes['burst']>>,
    signIns: [] as { id: string; occurredAt: Date }[],
  };
  const log = new JobLog(redis);
  const watch = new PlatformWatch(
    env,
    { transaction: (fn: (tx: unknown) => unknown) => fn({}) } as unknown as DatabaseService,
    redis,
    log,
    { waitingSince: () => Promise.resolve(world.waiting) } as unknown as FileScanRepository,
    { burst: () => Promise.resolve(world.burst) } as unknown as WrongCodes,
    { since: () => Promise.resolve(world.signIns) } as unknown as AuditLogReader,
    new Alerts(env, mail, redis),
  );
  return { watch, log, sent, world, keys };
}

const none = new Map<string, number>();

describe('the watch over the platform', () => {
  beforeEach(() => void vi.useFakeTimers({ now: start }));
  afterEach(() => void vi.useRealTimers());

  it('says nothing when all is well, and leaves a sign that the worker is alive', async () => {
    const { watch, sent, keys } = setup();
    expect(await watch.run(none, start)).toBe(0);
    expect(sent).toEqual([]);
    expect(keys.has('worker-alive')).toBe(true);
  });

  it('tells once a day about a job that stopped, and not about one that ran', async () => {
    const { watch, log, sent } = setup();
    const jobs = new Map([
      ['stopped', 3 * HOUR],
      ['runs', 3 * HOUR],
    ]);
    // New here: both count from now.
    expect(await watch.run(jobs, start)).toBe(0);
    vi.setSystemTime(after(4));
    await log.run('runs', () => Promise.resolve(0));
    await expect(log.run('stopped', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await watch.run(jobs, after(4))).toBe(1);
    expect(sent[0]?.text).toContain('stopped');
    expect(sent[0]?.text).not.toContain('runs');
    expect(await watch.run(jobs, after(4.1))).toBe(0);
  });

  it('gives the jobs time to catch up after the worker was down', async () => {
    const { watch, log } = setup();
    vi.setSystemTime(after(-48));
    await log.run('daily', () => Promise.resolve(0));
    vi.setSystemTime(start);
    const jobs = new Map([['daily', 26 * HOUR]]);
    expect(await watch.run(jobs, after(1))).toBe(0);
    expect(await watch.run(jobs, after(3))).toBe(1);
  });

  it('tells about files that wait, and codes being guessed, in one email', async () => {
    const { watch, sent, world } = setup();
    world.waiting = 7;
    world.burst = { oneAddress: true, count: 40 };
    expect(await watch.run(none, start)).toBe(1);
    expect(sent[0]?.text).toContain('7');
    expect(sent[0]?.text).toContain('40');
  });

  it('tells about an admin who came at night, each time once', async () => {
    const { watch, sent, world } = setup();
    world.signIns = [
      { id: 'day', occurredAt: new Date('2027-01-09T12:00:00Z') },
      { id: 'night', occurredAt: new Date('2027-01-10T00:30:00Z') },
    ];
    expect(await watch.run(none, start)).toBe(1);
    expect(sent[0]?.text.match(/دخل/g)).toHaveLength(1);
    expect(await watch.run(none, start)).toBe(0);
  });
});

it('knows night in Cairo, in winter and in summer', () => {
  expect(atNight(new Date('2027-01-10T22:59:00Z'))).toBe(false);
  expect(atNight(new Date('2027-01-10T23:00:00Z'))).toBe(true);
  expect(atNight(new Date('2027-01-11T04:00:00Z'))).toBe(false);
  expect(atNight(new Date('2027-07-10T22:00:00Z'))).toBe(true);
  expect(atNight(new Date('2027-07-11T03:00:00Z'))).toBe(false);
});

it('waits longer for jobs that run less often', () => {
  expect(lateAfter(SCHEDULES['live-watch'])).toBe(HOUR / 2);
  expect(lateAfter(SCHEDULES['help-watch'])).toBe(3 * HOUR);
  expect(lateAfter(SCHEDULES['alert-watch'])).toBe(26 * HOUR);
  expect(lateAfter(SCHEDULES['family-week-messages'])).toBe(7 * 24 * HOUR);
});
