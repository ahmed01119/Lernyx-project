import { TestBed } from '@angular/core/testing';
import ar from './ar.json';
import en from './en.json';
import { LxBytesPipe, LxDurationPipe } from './format.pipes';
import { LanguageService } from './language.service';

describe('LxDurationPipe', () => {
  const pipe = new LxDurationPipe();

  it('writes minutes and seconds, adding hours only when needed', () => {
    expect(pipe.transform(0)).toBe('0:00');
    expect(pipe.transform(754)).toBe('12:34');
    expect(pipe.transform(3725)).toBe('1:02:05');
    expect(pipe.transform(null)).toBe('');
  });
});

describe('LxBytesPipe', () => {
  function pipeFor(lang: 'ar' | 'en'): LxBytesPipe {
    const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LanguageService,
          useValue: {
            lang: () => lang,
            formatNumber: (v: number, o?: Intl.NumberFormatOptions) =>
              new Intl.NumberFormat(locale, o).format(v),
          },
        },
      ],
    });
    return TestBed.runInInjectionContext(() => new LxBytesPipe());
  }

  it('picks the largest unit below 1024', () => {
    const pipe = pipeFor('en');
    expect(pipe.transform(512)).toBe('512 B');
    expect(pipe.transform(1536)).toBe('2 KB');
    expect(pipe.transform(5.5 * 1024 * 1024)).toBe('5.5 MB');
    expect(pipe.transform(100 * 1024 ** 3)).toBe('100 GB');
  });

  it('spells units out in Arabic, with Western digits (D69)', () => {
    expect(pipeFor('ar').transform(5.5 * 1024 * 1024)).toBe('5.5 ميجابايت');
  });
});

// Each media kind needs its upload messages in both languages.
describe('media copy', () => {
  for (const [lang, file] of [
    ['ar', ar],
    ['en', en],
  ] as const) {
    it(`${lang} has every kind`, () => {
      for (const group of ['add', 'wrongType', 'tooLarge', 'invalid'] as const) {
        for (const kind of ['VIDEO', 'DOCUMENT'] as const) {
          expect(file.media[group][kind], `${group}.${kind}`).toBeTruthy();
        }
      }
    });
  }
});
