import { isHeld, namesTeam } from './held.js';

describe('namesTeam', () => {
  it.each([
    'المستر بيخوفني',
    'انا خايفه من المدرّس',
    'my teacher scares me',
    'هاني بيبعتلي',
    'في السنتر',
  ])('finds %s', (text) => expect(namesTeam(text, ['هاني كمال'])).toBe(true));
  it.each(['بابا بيضربني', 'أنا عايزة أموت', 'someone online', 'مستني الامتحان'])(
    'finds nobody of the team in %s',
    (text) => expect(namesTeam(text, ['هاني كمال'])).toBe(false),
  );
});

describe('isHeld', () => {
  it('keeps from the team what may be about it, and harm by nobody named', () => {
    expect(isHeld('ABUSE', 'TEAM', false)).toBe(true);
    expect(isHeld('SELF_HARM', 'UNCLEAR', false)).toBe(true);
    expect(isHeld('DANGER', 'NOBODY', false)).toBe(true);
    // The model says otherwise, the words do not.
    expect(isHeld('ABUSE', 'OUTSIDE', true)).toBe(true);
    expect(isHeld('SELF_HARM', 'NOBODY', true)).toBe(true);
  });
  it('tells the owner of the rest', () => {
    expect(isHeld('SELF_HARM', 'NOBODY', false)).toBe(false);
    expect(isHeld('ABUSE', 'OUTSIDE', false)).toBe(false);
  });
});
