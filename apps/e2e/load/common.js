/* global open */
import { SharedArray } from 'k6/data';

const [data] = new SharedArray('load', () => [JSON.parse(open('../.data/load.json'))]);
export const { slug, examId, videoId, tokens } = data;
export const api = `${data.site}/api/v1/learn/t/${slug}`;

/** `kind` says which target an answer's time is held to (docs/requirements.md, 11.6). */
export const as = (student, kind, name) => ({
  headers: { Authorization: `Bearer ${tokens[student]}`, 'Content-Type': 'application/json' },
  tags: { kind, name },
});

export const targets = {
  'http_req_duration{kind:read}': ['p(95)<300'],
  'http_req_duration{kind:write}': ['p(95)<500'],
  http_req_failed: ['rate<0.001'],
};
