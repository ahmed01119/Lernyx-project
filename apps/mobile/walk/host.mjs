// Walks through the app in a simulator, as a student (M11.5):
//   node walk/host.mjs ios|android <folder for the pictures>
// Needs a fresh database and the API on port 3000 with a LiveKit server, both on this computer
// (.github/workflows/iphone.yml starts them), and an installed app whose pages hold walk/page.js.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';

const [platform, shots] = process.argv.slice(2);
const root = join(import.meta.dirname, '../../..');
const fromApi = createRequire(join(root, 'apps/api/package.json'));
const livekit = join(root, 'apps/web/node_modules/livekit-client/dist/livekit-client.umd.js');
const { Client } = fromApi('pg');
const { PDFDocument } = fromApi('pdf-lib');
const { Redis } = fromApi('ioredis');

const ID = 'app.lernova.mobile';
const API = 'http://localhost:3000/api/v1';
/** Names of this run, so that it can be repeated on one database. */
const RUN = Date.now().toString(36);
const SLUG = `walk-${RUN}`;
const TEACHER = `teacher-${RUN}@example.com`;
const STUDENT = `student-${RUN}@example.com`;
const PASSWORD = 'kitab-el-fizya-2026';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(shots, { recursive: true });

// --- What the app is asked to do on each kind of phone

const phone =
  platform === 'ios'
    ? {
        ready() {
          execFileSync('xcrun', ['simctl', 'privacy', 'booted', 'grant', 'microphone', ID]);
        },
        start: () =>
          execFileSync('xcrun', [
            ...['simctl', 'launch', '--terminate-running-process', 'booted', ID],
            ...['-AppleLanguages', '(ar)', '-AppleLocale', 'ar_EG'],
          ]),
        shot: (file) =>
          execFileSync('xcrun', ['simctl', 'io', 'booted', 'screenshot', file], {
            stdio: 'ignore',
          }),
      }
    : {
        ready() {
          for (const port of [3000, 3099, 7880, 7881]) {
            execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`]);
          }
          execFileSync('adb', ['shell', 'pm', 'grant', ID, 'android.permission.RECORD_AUDIO']);
        },
        start() {
          execFileSync('adb', ['shell', 'am', 'force-stop', ID]);
          execFileSync('adb', ['shell', 'am', 'start', '-n', `${ID}/.MainActivity`]);
        },
        // Black on the pages that keep screenshots out (10.84).
        shot: (file) =>
          execFileSync('sh', ['-c', `adb exec-out screencap -p > "${file.replaceAll('\\', '/')}"`]),
      };

// --- The server the app's pages and the teacher's browser talk to

/** The API writes the codes it would have sent there, newest first. Each is given out once. */
const used = new Set();
async function codeFor(email) {
  for (let i = 0; i < 40; i++) {
    const lines = readFileSync(join(root, 'dev-otp-codes.txt'), 'utf8').split('\n');
    const line = lines.find((l) => l.includes(email) && !used.has(l));
    if (line) {
      used.add(line);
      return line.slice(0, 6);
    }
    await wait(250);
  }
  throw new Error(`No code for ${email}`);
}
let plan;
let ticket;
let allowMic;
let starts = 0;
let heard = false;
let failed = false;
let shotNumber = 0;
const signals = {};
const signal = (name) => {
  signals[name] ??= Promise.withResolvers();
  return signals[name];
};

const answers = {
  '/teacher.html': () => readFileSync(join(import.meta.dirname, 'teacher.html')),
  '/livekit.js': () => readFileSync(livekit),
  '/ticket': () => JSON.stringify(ticket),
  // Only when the student comes to the class: its sound and picture take much of a small Mac, and
  // slowed the sign-in down.
  '/teach': async () => {
    openTeacher();
    await within(signal('on-air').promise, 60, 'the teacher');
    console.log('The class is on.');
  },
  '/on-air': () => signal('on-air').resolve(),
  '/hears': (body) => (heard ||= body.toString() === 'audio'),
  '/trouble': (body) => signal('trouble').reject(new Error(`The teacher's page: ${body}`)),
  '/plan': () => JSON.stringify({ ...plan, start: ++starts }),
  '/code': async (_, url) => JSON.stringify({ code: await codeFor(url.searchParams.get('for')) }),
  '/allow-mic': () => allowMic(),
  '/heard': async () => {
    for (let i = 0; i < 20 && !heard; i++) await wait(500);
    return JSON.stringify({ heard });
  },
  '/say': (body) => {
    const { line, ok } = JSON.parse(body);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
  },
  '/end': (body) => {
    failed ||= JSON.parse(body).failed;
    signal(`end-${starts}`).resolve();
  },
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const parts = [];
  for await (const part of req) parts.push(part);
  const body = Buffer.concat(parts);
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    if (url.pathname.startsWith('/shot/')) {
      const name = url.pathname.slice(6).replaceAll(/[^a-z-]/g, '');
      phone.shot(join(shots, `${String(++shotNumber).padStart(2, '0')}-${name}.png`));
      res.end();
      return;
    }
    const answer = answers[url.pathname];
    if (!answer) res.statusCode = 404;
    if (url.pathname.endsWith('.html')) res.setHeader('Content-Type', 'text/html');
    const text = await answer?.(body, url);
    res.end(typeof text === 'string' || Buffer.isBuffer(text) ? text : '');
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e));
  }
}).listen(3099, '127.0.0.1');

let teacher;
function openTeacher() {
  // Its complaints are kept beside the pictures: without a window nobody sees it wait.
  const log = openSync(join(shots, 'teacher.log'), 'w');
  teacher = spawn(
    CHROME,
    [
      '--headless=new',
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'lx-walk-'))}`,
      '--no-first-run',
      '--no-default-browser-check',
      // On a Mac it would ask the user for the keychain.
      '--use-mock-keychain',
      '--password-store=basic',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-logging=stderr',
      'http://127.0.0.1:3099/teacher.html',
    ],
    { stdio: ['ignore', log, log] },
  );
  teacher.on('error', (e) => signal('trouble').reject(e));
}
const within = (promise, seconds, what) =>
  Promise.race([
    promise,
    signal('trouble').promise,
    wait(seconds * 1000).then(() => {
      throw new Error(`Waited ${seconds} s for ${what}`);
    }),
  ]);

// --- A teacher with a course of each kind of thing, and a student who has it

const db = new Client({ connectionString: process.env.DATABASE_MIGRATION_URL });
const redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : null;

async function call(method, path, body, headers = {}) {
  const res = await fetch(path.startsWith('http') ? path : API + path, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text).data : undefined;
}

async function signUp(accountType, fullName, identifier) {
  // Sign-ups from one address are limited.
  await redis?.flushall();
  const device = {
    id: `walk-${accountType}-${RUN}-${'z'.repeat(20)}`,
    platform: 'WEB',
    label: 'Walk',
  };
  const made = await call('POST', '/auth/register', {
    ...{ accountType, fullName, identifier, device },
    ...{ password: PASSWORD, locale: 'ar', acceptTerms: true },
  });
  const { verificationId } = made.challenge;
  const code = await codeFor(identifier);
  return call('POST', '/auth/otp/verify', { verificationId, code, device });
}

async function seed(video) {
  const run = async (sql, args) => (await db.query(sql, args)).rows[0];
  const teacher = await signUp('TEACHER', 'هاني كمال', TEACHER);
  const student = await signUp('STUDENT', 'مريم سامح', STUDENT);
  const mine = { Authorization: `Bearer ${teacher.accessToken}` };
  const { workspace } = await call(
    'POST',
    '/teacher-application',
    { workspaceName: 'فيزياء مع هاني كمال', slug: SLUG },
    mine,
  );
  await run(`update workspaces set status = 'ACTIVE' where id = $1`, [workspace.id]);
  await run(`insert into platform_plans (code, name_ar, name_en) values ('WALK', 'تجربة', 'Walk')
    on conflict (code) do nothing`);
  await run(`insert into platform_plan_versions
      (plan_id, version, max_students, max_storage_gb, max_assistants)
    select id, 1, 100, 10, 5 from platform_plans where code = 'WALK'
    on conflict do nothing`);
  await run(
    `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
     select $1, v.id, now() - interval '1 minute', now() + interval '1 month'
     from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'WALK'`,
    [workspace.id],
  );
  const grade = await run(`select g.id from grade_levels g
    join education_stages s on s.id = g.stage_id join education_systems y on y.id = s.system_id
    where y.code = 'GENERAL' and s.code = 'SECONDARY' order by g.sort_order limit 1`);
  const subject = await run(`select id from subjects where code = 'PHYSICS'`);
  await run(`update student_profiles set grade_level_id = $2 where user_id = $1`, [
    student.user.id,
    grade.id,
  ]);
  await redis?.flushall();

  const team = { ...mine, 'X-Workspace-Id': workspace.id };
  const post = (path, body = {}) => call('POST', `/workspace${path}`, body, team);
  const patch = (path, body) => call('PATCH', `/workspace${path}`, body, team);
  const get = (path) => call('GET', `/workspace${path}`, undefined, team);
  const about = { gradeLevelId: grade.id, subjectId: subject.id };

  const upload = async (ticketPath, kind, fileName, bytes) => {
    const file = await post(ticketPath, { kind, fileName, sizeBytes: bytes.length });
    const sent = await fetch(new URL(file.uploadUrl, API), {
      method: 'PUT',
      headers: { 'Upload-Offset': '0', 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    if (!sent.ok) throw new Error(`Upload of ${fileName}: ${sent.status} ${await sent.text()}`);
    return file.media.id;
  };

  const course = await post('/courses', { title: 'الفيزياء، الترم الأول', ...about });
  const made = await post(`/courses/${course.id}/units`, { title: 'الحركة' });
  const unitId = made.units[0].id;
  const add = async (kind, title) =>
    (await post(`/courses/${course.id}/lessons`, { unitId, title, kind })).units[0].lessons.find(
      (l) => l.title === title,
    ).id;
  const lesson = await add('LESSON', 'السرعة والعجلة');
  const exam = await add('EXAM', 'امتحان الحركة');
  const homework = await add('ASSIGNMENT', 'واجب صفحة 40');
  const live = await add('LIVE', 'مراجعة الباب الأول');

  const media = await upload(`/lessons/${lesson}/media`, 'VIDEO', 'lesson.mp4', video);
  await post(`/media/${media}/complete`);
  const { version } = await post(`/exams/${exam}/questions`, {
    ...{ kind: 'ESSAY', body: 'سيارة تقطع 300 متر في 15 ثانية. احسب سرعتها.' },
    ...{ points: 4, explanation: '20 م/ث' },
  });
  await patch(`/exams/${exam}`, {
    ...{ version, title: 'امتحان الحركة', instructions: '', durationMinutes: null },
    ...{ opensAt: null, closesAt: null, maxAttempts: 1, reveal: 'ON_REQUEST' },
    ...{ shuffleQuestions: false, shuffleOptions: false },
  });
  await patch(`/assignments/${homework}`, {
    ...{ version: 1, type: 'UPLOAD', title: 'واجب صفحة 40', maxScore: 10 },
    ...{ instructions: 'حل تمارين صفحة 40.', dueAt: null, acceptLate: true },
  });
  await patch(`/live/${live}`, {
    ...{ version: 1, title: 'مراجعة الباب الأول', description: '', durationMinutes: 60 },
    startsAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await post(`/courses/${course.id}/publish`, {
    version: (await get(`/courses/${course.id}`)).version,
  });

  const pdf = await PDFDocument.create();
  for (let i = 1; i <= 4; i++) {
    const page = pdf.addPage([420, 595]);
    page.drawText(`Chapter 1: Motion - page ${i}`, { x: 40, y: 520, size: 20 });
  }
  const book = await post('/books', { title: 'مذكرة الفيزياء', description: '', ...about });
  const file = await upload(
    `/books/${book.id}/file`,
    'DOCUMENT',
    'book.pdf',
    Buffer.from(await pdf.save()),
  );
  const ready = await post(`/books/${book.id}/file/${file}/complete`);
  await post(`/books/${book.id}/publish`, { version: ready.version });

  for (const target of [
    { kind: 'COURSE', id: course.id },
    { kind: 'BOOK', id: book.id },
  ]) {
    await post('/access', { identifier: STUDENT, target, endsOn: null });
  }

  await post(`/live/${live}/start`);
  ticket = await post(`/live/${live}/join`);
  allowMic = () =>
    call('PUT', `/workspace/live/${live}/students/${student.user.id}/mic`, { allowed: true }, team);
  await redis?.flushall();
  return {
    ...{ student: STUDENT, password: PASSWORD, slug: SLUG, course: course.id },
    ...{ lesson, exam, homework, live, book: book.id },
  };
}

// --- The walk

/** A Mac of GitHub is busy for a while after it starts a simulator; the app is not timed in that. */
async function calm(seconds) {
  const from = Date.now();
  const before = loadavg()[0];
  while (loadavg()[0] > availableParallelism() && Date.now() - from < seconds * 1000) {
    await wait(2000);
  }
  const waited = Math.round((Date.now() - from) / 1000);
  console.log(`Load ${before.toFixed(1)}, after ${waited} s ${loadavg()[0].toFixed(1)}.`);
}

signal('trouble').promise.catch(() => undefined);
try {
  await db.connect();
  plan = await seed(readFileSync(join(import.meta.dirname, 'lesson.mp4')));
  await calm(90);
  console.log('Opening the app.');

  phone.ready();
  phone.start();
  await within(signal('end-1').promise, 420, 'the walk');
  // The class is over; what it took goes to the phone.
  teacher?.kill();
  await calm(60);
  phone.start();
  await within(signal('end-2').promise, 240, 'the second start');
} catch (e) {
  failed = true;
  console.error(e);
  try {
    phone.shot(join(shots, '99-stopped.png'));
  } catch {
    // No phone to take a picture of.
  }
} finally {
  teacher?.kill();
  server.close();
  await db.end();
  redis?.disconnect();
}
console.log(failed ? 'The walk found something wrong.' : 'The walk went well.');
process.exit(failed ? 1 : 0);
