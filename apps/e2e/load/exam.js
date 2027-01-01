/* global __ENV */
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Rate } from 'k6/metrics';
import { api, as, examId, targets, tokens } from './common.js';

// Students start one exam within two minutes, save an answer about every 30 seconds, and send it
// (docs/requirements.md, 11.8).

const STUDENTS = Number(__ENV.STUDENTS || tokens.length);
const START_SECONDS = Number(__ENV.START_SECONDS || 120);
const SAVES = Number(__ENV.SAVES || 6);
const PACE = Number(__ENV.PACE || 30);

const submitted = new Rate('submitted');

export const options = {
  scenarios: {
    exam: {
      executor: 'per-vu-iterations',
      vus: STUDENTS,
      iterations: 1,
      maxDuration: `${START_SECONDS + SAVES * PACE * 2 + 120}s`,
    },
  },
  thresholds: { ...targets, submitted: ['rate>=0.999'] },
};

export default function () {
  const student = exec.scenario.iterationInTest;
  sleep(Math.random() * START_SECONDS);
  http.get(`${api}/exams/${examId}`, as(student, 'read', 'exam page'));
  const start = http.post(`${api}/exams/${examId}/attempts`, '{}', as(student, 'write', 'start'));
  if (!check(start, { started: (r) => r.status < 300 })) {
    submitted.add(false);
    return;
  }
  const { id, questions } = start.json('data');
  for (let i = 0; i < SAVES; i++) {
    sleep(PACE * (0.5 + Math.random()));
    const question = questions[i % questions.length];
    const answer = {
      questionId: question.id,
      optionIds: question.options.length ? [question.options[i % question.options.length].id] : [],
      answer: question.kind === 'TRUE_FALSE' ? i % 2 === 0 : null,
      text: '',
    };
    http.put(
      `${api}/attempts/${id}/answers`,
      JSON.stringify({ answers: [answer] }),
      as(student, 'write', 'save'),
    );
  }
  const end = http.post(`${api}/attempts/${id}/submit`, '{}', as(student, 'write', 'submit'));
  submitted.add(end.status < 300);
}
