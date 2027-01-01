/* global __ENV */
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { api, as, targets, tokens, videoId } from './common.js';

// Students open a lesson's video and report what they watched every 15 seconds (11.8). The video
// itself is not fetched: it comes from Bunny Stream.

const VIEWERS = Number(__ENV.VIEWERS || Math.min(1000, tokens.length));
const MINUTES = Number(__ENV.MINUTES || 3);
const EVERY = 15;

export const options = {
  scenarios: {
    watch: {
      executor: 'per-vu-iterations',
      vus: VIEWERS,
      iterations: 1,
      maxDuration: `${MINUTES + 2}m`,
    },
  },
  thresholds: targets,
};

export default function () {
  const student = exec.scenario.iterationInTest;
  sleep(Math.random() * EVERY);
  const play = http.post(`${api}/media/${videoId}/play`, '{}', as(student, 'write', 'play'));
  if (!check(play, { plays: (r) => r.status < 300 })) return;
  const { sessionId, durationSeconds } = play.json('data');
  let at = 0;
  for (let i = 0; i < (MINUTES * 60) / EVERY; i++) {
    sleep(EVERY);
    const from = at;
    at = Math.min(at + EVERY, durationSeconds);
    const ranges = at > from ? [[from, at]] : [];
    if (at === durationSeconds) at = 0;
    http.post(
      `${api}/sessions/${sessionId}/heartbeat`,
      JSON.stringify({ positionSeconds: from, ranges }),
      as(student, 'write', 'heartbeat'),
    );
  }
}
