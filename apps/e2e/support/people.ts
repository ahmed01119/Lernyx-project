import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { databaseUrl, ROOT, SITE } from './settings.ts';

export const PASSWORD = 'kitab-el-fizya-2026';
const CODES = join(ROOT, 'dev-otp-codes.txt');
export const pool = new Pool({ connectionString: databaseUrl(), max: 2, allowExitOnIdle: true });

export const newEmail = (who: string) => `${who}.${randomUUID().slice(0, 12)}@example.com`;
/** Limits count by address, and all of this comes from one machine. */
export const newAddress = () =>
  `10.${[0, 0, 0].map(() => 1 + Math.floor(Math.random() * 250)).join('.')}`;

/** The newest code sent to this address, other than one used already. */
export async function codeFor(email: string, except?: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const lines = existsSync(CODES) ? readFileSync(CODES, 'utf8').split(/\r?\n/) : [];
    const code = lines.find((line) => line.split(/\s+/)[1] === email)?.slice(0, 6);
    if (code && code !== except) return code;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`No code was sent to ${email}`);
}

/** More devices of a student, without signing in on them. */
export async function addDevices(email: string, count: number): Promise<void> {
  await pool.query(
    `insert into user_devices (user_id, device_key_hash, platform, label)
     select id, gen_random_uuid()::text, 'WEB', 'E2E' from users, generate_series(1, $2)
     where email = $1`,
    [email, count],
  );
}

type Body = Record<string, unknown>;

/** Asks the API as somebody, without a browser: what a test needs before it starts. */
export class Caller {
  private readonly headers: Record<string, string> = { 'X-Forwarded-For': newAddress() };

  as(token: string, workspaceId?: string): this {
    this.headers['Authorization'] = `Bearer ${token}`;
    if (workspaceId) this.headers['X-Workspace-Id'] = workspaceId;
    return this;
  }

  async ask<T = Body>(method: string, path: string, body?: Body): Promise<T> {
    const answer = await fetch(`${SITE}/api/v1${path}`, {
      method,
      headers: { ...this.headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
    return (text ? (JSON.parse(text) as { data: T }).data : undefined) as T;
  }

  async send(path: string, bytes: Uint8Array): Promise<void> {
    const answer = await fetch(`${SITE}${path}`, {
      method: 'PUT',
      headers: {
        ...this.headers,
        'Upload-Offset': '0',
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from(bytes),
    });
    if (!answer.ok) throw new Error(`upload: ${answer.status} ${await answer.text()}`);
  }
}

/** An account made without a browser. */
export async function newAccount(accountType: 'STUDENT' | 'TEACHER', fullName: string) {
  const caller = new Caller();
  const email = newEmail(accountType.toLowerCase());
  const device = { id: `e2e-${randomUUID()}`, platform: 'WEB', label: 'E2E' };
  const { challenge } = await caller.ask<{ challenge: { verificationId: string } }>(
    'POST',
    '/auth/register',
    {
      fullName,
      identifier: email,
      password: PASSWORD,
      locale: 'ar',
      acceptTerms: true,
      accountType,
      device,
    },
  );
  const code = await codeFor(email);
  const { accessToken } = await caller.ask<{ accessToken: string }>('POST', '/auth/otp/verify', {
    verificationId: challenge.verificationId,
    code,
    device,
  });
  return { email, code, caller: caller.as(accessToken), token: accessToken };
}

interface Course {
  id: string;
  version: number;
  units: { id: string; lessons: { id: string; version: number; title: string }[] }[];
}

/** A teacher at work: a published course for sale, with a video and an exam in it. */
export async function newTeacher(
  account: () => ReturnType<typeof newAccount> = () => newAccount('TEACHER', 'هاني كمال'),
) {
  const { email, code, caller, token } = await account();
  const slug = `teacher-${randomUUID().slice(0, 8)}`;
  const { workspace } = await caller.ask<{ workspace: { id: string } }>(
    'POST',
    '/teacher-application',
    { workspaceName: 'الفيزياء مع هاني', slug },
  );
  // Accepted by the platform's team, on its first plan.
  await pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspace.id]);
  await pool.query(
    `insert into platform_plans (code, name_ar, name_en) values ('E2E', 'تجربة', 'Trial')
     on conflict (code) do nothing`,
  );
  await pool.query(
    `insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
     select id, 1, 1000, 10, 5 from platform_plans where code = 'E2E' on conflict do nothing`,
  );
  await pool.query(
    `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
     select $1, v.id, now() - interval '1 minute', now() + interval '1 month'
     from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'E2E'`,
    [workspace.id],
  );
  caller.as(token, workspace.id);
  const team = <T = Body>(method: string, path: string, body?: Body) =>
    caller.ask<T>(method, `/workspace${path}`, body);

  const { rows } = await pool.query<{ grade: string; subject: string }>(
    `select (select g.id from grade_levels g join education_stages s on s.id = g.stage_id
             where s.code = 'SECONDARY' and g.is_active order by g.sort_order limit 1) as grade,
            (select id from subjects where code = 'PHYSICS') as subject`,
  );
  const title = 'الفيزياء، الترم الأول';
  const { id } = await team<Course>('POST', '/courses', {
    title,
    gradeLevelId: rows[0].grade,
    subjectId: rows[0].subject,
  });
  const at = `/courses/${id}`;
  const unitId = (await team<Course>('POST', `${at}/units`, { title: 'الحركة' })).units[0].id;
  await team('POST', `${at}/lessons`, { unitId, title: 'السرعة', kind: 'LESSON' });
  const made = await team<Course>('POST', `${at}/lessons`, {
    unitId,
    title: 'اختبار السرعة',
    kind: 'EXAM',
  });
  const [lesson, exam] = made.units[0].lessons;

  const video = readFileSync(join(import.meta.dirname, '../fixtures/lesson.mp4'));
  const upload = await team<{ uploadUrl: string; media: { id: string } }>(
    'POST',
    `/lessons/${lesson.id}/media`,
    { kind: 'VIDEO', fileName: 'lesson.mp4', sizeBytes: video.length },
  );
  await caller.send(upload.uploadUrl, video);
  await team('POST', `/media/${upload.media.id}/complete`);

  for (const question of QUESTIONS) await team('POST', `/exams/${exam.id}/questions`, question);
  const { version } = await team<{ version: number }>('GET', `/exams/${exam.id}`);
  await team('PATCH', `/exams/${exam.id}`, {
    version,
    title: 'اختبار السرعة',
    instructions: '',
    durationMinutes: 30,
    opensAt: null,
    closesAt: null,
    maxAttempts: 1,
    shuffleQuestions: false,
    shuffleOptions: false,
    reveal: 'ON_REQUEST',
  });
  await team('PUT', `${at}/price`, { pricePiasters: 30_000, access: { kind: 'DAYS', days: 30 } });
  await team('POST', '/transfer-accounts', {
    method: 'INSTAPAY',
    account: 'hany@instapay',
    holderName: 'Hany Kamal',
  });
  await team('POST', `${at}/publish`, {
    version: (await team<Course>('GET', at)).version,
  });

  let usedCode = code;
  return {
    email,
    /** The code of their last sign-in: each new device needs a newer one. */
    usedCode: (now?: string) => (usedCode = now ?? usedCode),
    slug,
    videoId: upload.media.id,
    examId: exam.id,
    course: { id, title, page: `/t/${slug}/c/${id}` },
    payPage: `/learn/pay/${slug}/c/${id}`,
    lessonPage: `/t/${slug}/c/${id}/l/${lesson.id}`,
    examPage: `/t/${slug}/c/${id}/e/${exam.id}`,
    /** A card's code that opens the course. */
    newCode: async () => {
      const batch = await team<{ id: string }>('POST', '/code-batches', {
        target: { kind: 'COURSE', id },
        count: 1,
        label: 'E2E',
        access: { kind: 'DAYS', days: 30 },
        redeemBy: null,
      });
      const { codes } = await team<{ codes: { code: string }[] }>(
        'GET',
        `/code-batches/${batch.id}/export`,
      );
      return codes[0].code;
    },
    /** Opens the course for a student, as a teacher paid in cash does. */
    give: (identifier: string) =>
      team('POST', '/access', { identifier, target: { kind: 'COURSE', id }, endsOn: null }),
    team,
  };
}
export type Teacher = Awaited<ReturnType<typeof newTeacher>>;

export const QUESTIONS = [
  {
    kind: 'SINGLE',
    body: 'ما وحدة قياس السرعة؟',
    points: 2,
    options: [
      { body: 'متر لكل ثانية', isCorrect: true },
      { body: 'كيلوجرام', isCorrect: false },
    ],
  },
  { kind: 'TRUE_FALSE', body: 'السرعة كمية متجهة.', points: 1, answer: true },
];
