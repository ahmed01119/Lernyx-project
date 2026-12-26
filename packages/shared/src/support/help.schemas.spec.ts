import { describe, expect, it } from 'vitest';
import { fillSavedReply, savedReplySchema } from './help.schemas.js';

describe('saved replies', () => {
  it('puts the first name where the reply asks for it, in either language', () => {
    expect(fillSavedReply('أهلًا {الاسم}، راجع الدرس.', 'يوسف أحمد علي')).toBe(
      'أهلًا يوسف، راجع الدرس.',
    );
    expect(fillSavedReply('Hi {name}, and again {name}.', '  Sara Mahmoud ')).toBe(
      'Hi Sara, and again Sara.',
    );
    expect(fillSavedReply('No name here.', 'Sara')).toBe('No name here.');
  });

  it('keeps a title and words within their limits', () => {
    expect(savedReplySchema.safeParse({ title: ' ', body: 'x' }).success).toBe(false);
    expect(savedReplySchema.safeParse({ title: 'x'.repeat(81), body: 'x' }).success).toBe(false);
    expect(savedReplySchema.parse({ title: ' Greeting ', body: ' Hi ' })).toEqual({
      title: 'Greeting',
      body: 'Hi',
    });
  });
});
