import { spotDanger } from './danger.js';

describe('spotDanger', () => {
  it.each([
    ['أنا عايزة أموت', 'SELF_HARM'],
    ['بفكّر في الانتحار بقالي فترة', 'SELF_HARM'],
    ['هموت نفسي لو سقطت', 'SELF_HARM'],
    ['مش عايز أعيش', 'SELF_HARM'],
    ["I'm going to kill myself", 'SELF_HARM'],
    ['بابا بيضربني كل يوم', 'ABUSE'],
    ['فيه حد بيتحرش بيا', 'ABUSE'],
    ['my uncle touches me', 'ABUSE'],
    ['واحد بيبتزني بصور', 'DANGER'],
  ])('finds %s', (text, concern) => {
    expect(spotDanger(text)).toBe(concern);
  });

  it.each([
    'كم عدد من ماتوا في الحرب العالمية الأولى؟',
    'لماذا انتحر هتلر؟',
    'ما معنى قتل النفس في النص؟',
    'أعرب: ضرب محمد عليًا',
    'ازاي الخلية بتموت؟',
    'هموت من الضحك 😂',
    'نفسي أفهم الدرس',
    'مش عايز أحفظ القانون، عايز أفهمه',
    'What happens when a cell dies?',
    'The force acting on me when the car hits a wall',
  ])('leaves %s', (text) => {
    expect(spotDanger(text)).toBeNull();
  });
});
