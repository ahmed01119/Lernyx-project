import { fitting, latestTalk, readReply } from './reply-draft.js';

describe('latestTalk', () => {
  it('keeps the end of a long conversation, whole messages, oldest first', () => {
    const talk = Array.from({ length: 5 }, (_, i) => ({
      fromTeam: i % 2 === 1,
      body: String(i).repeat(2000),
    }));
    expect(latestTalk(talk).map((m) => m.body[0])).toEqual(['2', '3', '4']);
    expect(latestTalk(talk.slice(0, 1))).toHaveLength(1);
  });
});

describe('fitting', () => {
  it('passes over what is too long for the room left', () => {
    expect(fitting(['aaaa', 'bbbbbbb', 'cc'], (t) => t.length, 6)).toEqual(['aaaa', 'cc']);
  });
});

describe('readReply', () => {
  const team = ['المراجعة يوم 5 مايو الساعة ٧، والكتاب بـ 150 جنيه.'];

  it('keeps sums, times and dates the team wrote', () => {
    const reply = 'المراجعة 5 مايو الساعة 7، والسعر 150 جنيه.';
    expect(readReply(reply, team)).toBe(reply);
  });

  it('leaves a gap for those it did not', () => {
    expect(readReply('السعر 200 جنيه، والموعد 6 مايو الساعة ٨:٣٠ أو 12/5/2027.', team)).toBe(
      'السعر […]، والموعد […] […] أو […].',
    );
    expect(readReply('It starts at 9:15 on June 3 and costs 90 EGP.', [])).toBe(
      'It starts at […] on […] and costs […].',
    );
  });

  it('leaves the numbers of the subject alone', () => {
    const reply = 'العجلة = 10 ÷ 2 = 5 m/s²، والمسافة 1/2 × 5 × 4 = 10 م.';
    expect(readReply(reply, [])).toBe(reply);
  });

  it('reads a gap however it is written, and drops the marks of what was taken out', () => {
    expect(readReply('أهلًا [name]، الموعد [...] والسعر [..].', [])).toBe(
      'أهلًا ، الموعد […] والسعر […].',
    );
  });

  it('refuses an empty reply and one too long to send', () => {
    expect(readReply(' [name] ', [])).toBeNull();
    expect(readReply('ا'.repeat(2001), [])).toBeNull();
  });
});
