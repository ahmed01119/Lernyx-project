import { randomInt } from 'node:crypto';
import { CARD_CODE_ALPHABET, CARD_CODE_LENGTH } from '@edu/shared';

/** A new code for a student's card (M5.6a): what its QR holds, hard to guess. */
export function newCardCode(): string {
  let code = '';
  for (let i = 0; i < CARD_CODE_LENGTH; i++) {
    code += CARD_CODE_ALPHABET[randomInt(CARD_CODE_ALPHABET.length)];
  }
  return code;
}
