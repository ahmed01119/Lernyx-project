import { ClaudeDrafter, readMessage } from './claude.drafter.js';

type Message = Parameters<typeof readMessage>[0];

const message = (text: string, stop: Message['stop_reason'] = 'end_turn'): Message => ({
  stop_reason: stop,
  content: [{ type: 'text', text, citations: null }],
  usage: { input_tokens: 1000, output_tokens: 100 } as Message['usage'],
});
const group = { requests: [1, 2, 3], question: 'Why?', answer: null, gap: 'CONFLICT' };

describe('readMessage', () => {
  it('reads the groups and what they cost', () => {
    expect(readMessage(message(JSON.stringify({ groups: [group] })))).toEqual({
      state: 'DONE',
      groups: [group],
      usage: { inputTokens: 1000, outputTokens: 100, costMicros: 3000 },
    });
  });

  it('refuses a reply that was cut, declined or misshapen, and still counts its cost', () => {
    const cases: [Message, string][] = [
      [message('{"groups":[', 'max_tokens'), 'max_tokens'],
      [message('', 'refusal'), 'refusal'],
      [message('{"groups":['), 'not_json'],
      [message('{"groups":[{"requests":["1"]}]}'), 'wrong_shape'],
    ];
    for (const [reply, reason] of cases) {
      expect(readMessage(reply)).toMatchObject({
        state: 'FAILED',
        reason,
        usage: { costMicros: 3000 },
      });
    }
  });
});

describe('ceiling', () => {
  it('is above what a long run was estimated to cost', () => {
    const talk = [{ fromTeam: false, body: 'س'.repeat(1200) }];
    const requests = Array.from({ length: 300 }, () => ({ course: 'c', about: 'l', talk }));
    // Section 10.76: 300 requests of 600 tokens come to about $0.44.
    expect(new ClaudeDrafter('key').ceiling({ requests, known: [] })).toBeGreaterThan(440_000);
  });
});
