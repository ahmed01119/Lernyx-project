import { ClaudeExplainer, toReply } from './claude.explainer.js';

describe('toReply', () => {
  const said = { answer: 'words', added: 'more' };

  it('puts a concern before anything else, and drops the words with it', () => {
    expect(toReply({ concern: 'ABUSE', who: 'TEAM', about: 'LESSON', ...said })).toEqual({
      about: 'CONCERN',
      concern: 'ABUSE',
      who: 'TEAM',
    });
  });

  it('keeps words for the lesson only', () => {
    expect(toReply({ concern: 'NONE', who: 'NOBODY', about: 'TEAM', ...said })).toEqual({
      about: 'TEAM',
    });
    expect(toReply({ concern: 'NONE', who: 'NOBODY', about: 'LESSON', ...said })).toEqual({
      about: 'LESSON',
      ...said,
    });
  });
});

describe('ceiling', () => {
  it('is above what one question was estimated to cost', () => {
    const brief = {
      course: 'c',
      lesson: 'l',
      text: 'س'.repeat(8000),
      questions: [],
      talk: [],
      asked: 'س',
      examLike: false,
    };
    // Section 10.79: about $0.032.
    expect(new ClaudeExplainer('key').ceiling(brief)).toBeGreaterThan(32_000);
  });
});
