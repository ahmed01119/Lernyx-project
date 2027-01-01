import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as fontkit from 'fontkit';

/** Text turned into shapes: an SVG path from its left end on the baseline, in font units. */
export interface MarkOutline {
  path: string;
  width: number;
  /** Of a capital letter. */
  height: number;
}

const FONTS = {
  arabic: '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2',
  latin: '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2',
} as const;
type Script = keyof typeof FONTS;

const require = createRequire(import.meta.url);
const opened = new Map<Script, fontkit.Font>();
function font(script: Script): fontkit.Font {
  let found = opened.get(script);
  if (!found) {
    found = fontkit.create(readFileSync(require.resolve(FONTS[script]))) as fontkit.Font;
    opened.set(script, found);
  }
  return found;
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Lays out a name and digits (the platform's fonts), joined Arabic letters included. PDFs have no
 * notion of joining or direction, so the letters are placed here. An Arabic text runs from the
 * right, with its Latin words and digits inside it running from the left.
 */
export function outlineText(text: string): MarkOutline {
  const runs = splitScripts(text);
  const rightToLeft = ARABIC.test(text.trim().charAt(0));
  let path = '';
  let x = 0;
  for (const run of rightToLeft ? runs.reverse() : runs) {
    const f = font(run.script);
    // Within a right-to-left text, the space after a word is on its left.
    const word = run.text.trimEnd();
    const turned = rightToLeft && run.script === 'latin';
    const { glyphs, positions } = f.layout(turned ? run.text.slice(word.length) + word : run.text);
    const unit = 1000 / f.unitsPerEm;
    glyphs.forEach((glyph, i) => {
      const at = positions[i];
      path += toSvg(glyph.path.commands, unit, x + at.xOffset * unit, at.yOffset * unit);
      x += at.xAdvance * unit;
    });
  }
  const latin = font('latin');
  return { path, width: x, height: (latin.capHeight / latin.unitsPerEm) * 1000 };
}

/** Pieces of one script. Spaces stay with the piece before them; other marks are in the Latin font. */
function splitScripts(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  for (const char of text.normalize('NFC')) {
    const last = runs.at(-1);
    const script: Script = ARABIC.test(char) ? 'arabic' : 'latin';
    // The dot between the name and the number belongs to neither side.
    const joins = script === last?.script && char !== '·' && !last.text.startsWith('·');
    if (last && (char === ' ' || joins)) last.text += char;
    else runs.push({ script, text: char });
  }
  return runs;
}

type Command = { command: string; args: number[] };
const LETTERS: Record<string, string> = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};

/** SVG's vertical axis points down, a font's points up. */
function toSvg(commands: Command[], unit: number, dx: number, dy: number): string {
  return commands
    .map(({ command, args }) => {
      const points = args.map((n, i) => (i % 2 ? -(n * unit + dy) : n * unit + dx).toFixed(1));
      return `${LETTERS[command]}${points.join(' ')}`;
    })
    .join('');
}
