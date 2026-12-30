import type { ReplyBrief } from '../application/reply-writer.port.js';
import { ClaudeReplyWriter } from './claude.reply-writer.js';

const brief = (letters: number): ReplyBrief => ({
  course: { title: 'c', description: '' },
  about: { kind: 'LESSON', title: 'l', description: '' },
  talk: [{ fromTeam: false, body: 'س'.repeat(letters) }],
  picture: false,
  questions: [],
  saved: [],
});

describe('ceiling', () => {
  it('is above what one reply was estimated to cost, and grows with what is sent', () => {
    const writer = new ClaudeReplyWriter('key');
    // Section 10.78: about $0.032.
    expect(writer.ceiling(brief(100))).toBeGreaterThan(32_000);
    expect(writer.ceiling(brief(6000))).toBeGreaterThan(writer.ceiling(brief(100)));
  });
});
