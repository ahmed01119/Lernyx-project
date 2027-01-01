import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Caller, newTeacher, pool } from '../support/people.ts';

// Fills a server with one teacher and many students for the load tests (README.md). Writes what k6
// needs to .data/load.json: their access tokens, made here with the server's own secret, since
// thousands of sign-ins are not what is measured.

const STUDENTS = Number(process.env['STUDENTS'] ?? 2000);
const HOURS = 3;
const secret = process.env['JWT_SECRET'];
if (!process.env['LOAD_SITE'] || !process.env['LOAD_DATABASE_URL'] || !secret) {
  throw new Error('LOAD_SITE, LOAD_DATABASE_URL and JWT_SECRET are needed');
}

// Real people are never mixed with these, whatever address was typed.
const { rows: others } = await pool.query(
  `select 1 from users where coalesce(email, '') not like '%@example.com' limit 1`,
);
if (others.length > 0) throw new Error('This server has real accounts on it: not filling it');

const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function tokenOf(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64({ alg: 'HS256' })}.${base64({
    sub: userId,
    sid: randomUUID(),
    iss: 'lernova-api',
    aud: 'lernova',
    iat: now,
    exp: now + HOURS * 3600,
  })}`;
  return `${body}.${createHmac('sha256', secret!).update(body).digest('base64url')}`;
}

async function newUsers(count: number, name: string) {
  const { rows } = await pool.query<{ id: string; email: string }>(
    `insert into users (full_name, email, password_hash, email_verified_at, status)
     select $2 || ' ' || n, 'load.' || gen_random_uuid() || '@example.com', 'x', now(), 'ACTIVE'
     from generate_series(1, $1::int) n returning id, email`,
    [count, name],
  );
  return rows;
}

const teacher = await newTeacher(async () => {
  const [user] = await newUsers(1, 'Teacher');
  const token = tokenOf(user.id);
  return { email: user.email, code: '', token, caller: new Caller().as(token) };
});
const students = await newUsers(STUDENTS, 'Student');
const ids = students.map((student) => student.id);
await pool.query(
  `insert into student_profiles (user_id) select unnest($1::uuid[]) on conflict do nothing`,
  [ids],
);
// One is given the course as the teacher does it; the others get a copy of that.
await teacher.give(students[0].email);
await pool.query(
  `insert into access_grants (workspace_id, student_user_id, kind, course_id, source, granted_by_user_id)
   select workspace_id, other, kind, course_id, source, granted_by_user_id
   from access_grants, unnest($2::uuid[]) other where student_user_id = $1`,
  [ids[0], ids.slice(1)],
);
// As on a server that has run for a day: the planner knows these tables.
await pool.query('analyze');

const out = join(import.meta.dirname, '../.data');
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, 'load.json'),
  JSON.stringify({
    site: process.env['LOAD_SITE'],
    slug: teacher.slug,
    examId: teacher.examId,
    videoId: teacher.videoId,
    tokens: ids.map(tokenOf),
  }),
);
console.log(`Ready: ${STUDENTS} students of ${teacher.slug}`);
await pool.end();
