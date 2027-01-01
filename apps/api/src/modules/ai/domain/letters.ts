/**
 * Arabic and Latin text with one spelling for what people type in several ways: no vowel marks or
 * stretching, one form of alef, ya and ta marbuta, small letters.
 */
export const plainLetters = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\p{Mn}\u0640]/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
