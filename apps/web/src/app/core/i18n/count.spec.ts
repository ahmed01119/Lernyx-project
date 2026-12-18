import ar from './ar.json';
import en from './en.json';

// Every plural form that Intl can pick for a count must exist for every counted noun (LxCountPipe).
const COUNTED = ['unitCount', 'lessonCount', 'bareLessons', 'freeLessonCount'] as const;

describe('plural forms', () => {
  for (const [lang, file] of [
    ['ar', ar],
    ['en', en],
  ] as const) {
    it(`${lang} has every form Intl uses`, () => {
      const rules = new Intl.PluralRules(lang);
      const needed = new Set(Array.from({ length: 201 }, (_, n) => rules.select(n)));
      for (const noun of COUNTED) {
        const forms = file.courses[noun] as Record<string, string>;
        for (const category of needed) expect(forms[category], `${noun}.${category}`).toBeTruthy();
      }
    });
  }
});
