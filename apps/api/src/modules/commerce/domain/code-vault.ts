import { createHmac, randomInt } from 'node:crypto';
import { CODE_ALPHABET, CODE_LENGTH } from '@edu/shared';
import { SecretBox } from '../../../common/crypto/secret-box.js';

/**
 * Makes prepaid codes and keeps them safe (section 14, "access-code guessing / leaks"): a code is
 * found by a keyed HMAC of it, and kept encrypted so the team can print it again. Both keys come
 * from DATA_ENCRYPTION_KEY; the HMAC key is derived from it under its own label, so the two never
 * share a key. A leaked database reveals no code.
 */
export class CodeVault {
  private readonly box: SecretBox;
  private readonly lookupKey: Buffer;

  constructor(secret: string) {
    this.box = new SecretBox(secret);
    // The old brand name stays in this label: changing it would break the lookup of every stored code.
    this.lookupKey = createHmac('sha256', secret).update('lernyx:access-code-lookup:v1').digest();
  }

  /** A new random code, 12 characters from the 31-character alphabet (about 59 bits). */
  make(): string {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    return code;
  }

  /** The lookup key of a normalized code. */
  hash(code: string): string {
    return createHmac('sha256', this.lookupKey).update(code).digest('base64url');
  }

  seal(code: string): string {
    return this.box.encrypt(code);
  }

  open(sealed: string): string {
    return this.box.decrypt(sealed);
  }
}
