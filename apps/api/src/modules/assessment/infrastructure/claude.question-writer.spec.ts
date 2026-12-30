import { AiNotSent } from '../../ai/application/ai-cost.js';
import type { QuestionBrief } from '../application/question-writer.port.js';
import { ClaudeQuestionWriter } from './claude.question-writer.js';

const brief: QuestionBrief = {
  system: 'General (عام)',
  grade: '1st Secondary (الصف الأول الثانوي)',
  subject: 'Physics (الفيزياء)',
  topic: 'Forces',
  difficulty: null,
  kind: 'TRUE_FALSE',
  count: 1,
  language: 'ar',
  text: '',
  known: ['Known?'],
};
const question = {
  body: 'القوة كمية متجهة.',
  options: [],
  answer: true,
  explanation: 'لها اتجاه.',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const message = (stop: string) =>
  reply(200, {
    id: 'm',
    type: 'message',
    role: 'assistant',
    stop_reason: stop,
    content: [{ type: 'text', text: JSON.stringify({ questions: [question] }) }],
    usage: { input_tokens: 1000, output_tokens: 100 },
  });

describe('ClaudeQuestionWriter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the brief and reads the questions with their cost', async () => {
    const fetch = vi.fn((_url: string, _init: { body: string }) =>
      Promise.resolve(message('end_turn')),
    );
    vi.stubGlobal('fetch', fetch);
    expect(await new ClaudeQuestionWriter('key').write(brief)).toEqual({
      state: 'DONE',
      questions: [question],
      usage: { inputTokens: 1000, outputTokens: 100, costMicros: 6000 },
    });
    const sent = JSON.parse(fetch.mock.calls[0][1].body) as {
      model: string;
      output_config: { effort: string; format: { type: string } };
      messages: { content: string }[];
    };
    expect(sent.model).toBe('claude-opus-5-6');
    expect(sent.output_config).toMatchObject({ effort: 'medium', format: { type: 'json_schema' } });
    expect(JSON.parse(sent.messages[0].content)).toMatchObject({
      kind: 'TRUE_FALSE',
      count: 1,
      known: ['Known?'],
      language: expect.stringContaining('Arabic') as string,
    });
  });

  it('uses nothing of an answer cut short, though it is paid for', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(message('max_tokens')));
    expect(await new ClaudeQuestionWriter('key').write(brief)).toMatchObject({
      state: 'FAILED',
      reason: 'max_tokens',
      usage: { costMicros: 6000 },
    });
  });

  it('asks once: a refusal is free, a broken line may not be', async () => {
    const fetch = vi.fn(() => Promise.resolve(reply(529, { error: { message: 'busy' } })));
    vi.stubGlobal('fetch', fetch);
    await expect(new ClaudeQuestionWriter('key').write(brief)).rejects.toThrow(AiNotSent);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', () => Promise.reject(new Error('reset')));
    await expect(new ClaudeQuestionWriter('key').write(brief)).rejects.not.toThrow(AiNotSent);
  });

  it('reserves more than ten questions are estimated to cost', () => {
    // Section 10.78: about $0.092.
    expect(new ClaudeQuestionWriter('key').ceiling(brief)).toBeGreaterThan(92_000);
  });
});
