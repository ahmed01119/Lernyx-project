import type { PerformanceFacts } from '@edu/shared';
import { AiNotSent } from '../../ai/application/ai-cost.js';
import type { SummaryBrief } from '../application/summary-writer.port.js';
import { ClaudeSummaryWriter } from './claude.summary-writer.js';

const facts: PerformanceFacts = {
  marks: [
    {
      itemId: 'an-id-of-ours',
      kind: 'EXAM',
      title: 'Quiz',
      score: 6,
      max: 10,
      percent: 60,
      at: '2026-12-01T10:00:00.000Z',
      classAverage: null,
    },
  ],
  average: 60,
  trend: null,
  lost: [],
  topics: [],
  missed: [],
  lessons: { out: 4, finished: 1 },
  lastWatchedAt: '2026-12-02T10:00:00.000Z',
  live: { held: 0, attended: 0 },
  groups: null,
};
const brief: SummaryBrief = { locale: 'ar', course: 'Physics', today: '2026-12-30', facts };
const words = { well: [], hard: ['60%'], changed: null, actions: [] };

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('ClaudeSummaryWriter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the facts without our ids and reads the words with their cost', async () => {
    const fetch = vi.fn((_url: string, _init: { body: string }) =>
      Promise.resolve(
        reply(200, {
          id: 'm',
          type: 'message',
          role: 'assistant',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(words) }],
          usage: { input_tokens: 1000, output_tokens: 100 },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    expect(await new ClaudeSummaryWriter('key').write(brief)).toEqual({
      state: 'DONE',
      words,
      usage: { inputTokens: 1000, outputTokens: 100, costMicros: 6000 },
    });
    const sent = JSON.parse(fetch.mock.calls[0][1].body) as {
      model: string;
      system: string;
      output_config: { effort: string; format: { type: string } };
      messages: { content: string }[];
    };
    expect(sent.model).toBe('claude-opus-5-6');
    expect(sent.output_config).toMatchObject({ effort: 'medium', format: { type: 'json_schema' } });
    expect(sent.system).toContain('Arabic');
    expect(sent.messages[0].content).toContain('"date":"2026-12-01"');
    expect(sent.messages[0].content).not.toContain('an-id-of-ours');
  });

  it('tells a refusal, which is free, from a line that broke', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(reply(401, { error: { message: 'no' } })));
    await expect(new ClaudeSummaryWriter('key').write(brief)).rejects.toThrow(AiNotSent);
    vi.stubGlobal('fetch', () => Promise.reject(new Error('reset')));
    await expect(new ClaudeSummaryWriter('key').write(brief)).rejects.not.toThrow(AiNotSent);
  });

  it('reserves more than a summary is estimated to cost', () => {
    // Section 10.77: about $0.046.
    expect(new ClaudeSummaryWriter('key').ceiling(brief)).toBeGreaterThan(46_000);
  });
});
