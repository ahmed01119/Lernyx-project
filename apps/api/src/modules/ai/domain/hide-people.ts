/** The marks what was taken out leaves behind. */
export const HIDDEN = { name: '[name]', contact: '[contact]' } as const;

const LINK = /(?:https?:\/\/|www\.)\S+/giu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const HANDLE = /(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]{3,}/gu;
// Egyptian mobiles and landlines, and numbers with a country code; digits may be spaced. Long
// plain numbers stay: in physics they are values.
const PHONE =
  /(?<![\p{L}\p{N}.])(?:(?:\+|00)\d(?:[\s-]?\d){8,13}|0(?:[\s-]?\d){8,10})(?![\p{L}\p{N}]|\.\d)/gu;

/** Letters people type for one another. */
const LETTERS: Record<string, string> = {
  ا: '[اأإآ]',
  أ: '[اأإآ]',
  إ: '[اأإآ]',
  آ: '[اأإآ]',
  ه: '[هة]',
  ة: '[هة]',
  ي: '[يى]',
  ى: '[يى]',
};

/** ٣ to 3, so digits are read one way. */
export const westernDigits = (text: string) =>
  text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));

/** «علي» typed as «على» cannot be told from the word «on», which every other sentence has. */
const pattern = (word: string) =>
  /^عل[يى]$/u.test(word)
    ? 'علي'
    : [...word].map((c) => LETTERS[c] ?? c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('');

/**
 * Takes out who people are before a text leaves the platform (D119): links, emails, account
 * names, phone numbers, and every part of the given names, also after و، ف، ب، ك، ل. A name
 * written in another form may remain; the owner's switch says so.
 */
export function hidePeople(text: string, names: string[]): string {
  let out = westernDigits(text)
    .replace(LINK, HIDDEN.contact)
    .replace(EMAIL, HIDDEN.contact)
    .replace(HANDLE, HIDDEN.contact)
    .replace(PHONE, HIDDEN.contact);
  const parts = [
    ...new Set(names.flatMap((n) => n.split(/[\s.,،()]+/u)).filter((p) => [...p].length >= 3)),
  ].sort((a, b) => b.length - a.length);
  if (parts.length > 0) {
    const all = parts.map(pattern).join('|');
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{M}])([وفبكل]?)(?:${all})(?![\\p{L}\\p{M}])`, 'giu'),
      `$1${HIDDEN.name}`,
    );
  }
  return out;
}
