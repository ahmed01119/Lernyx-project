import { argon2, randomBytes, timingSafeEqual, type Argon2Parameters } from 'node:crypto';
import { Injectable } from '@nestjs/common';

// Argon2id with OWASP's recommended minimum (19 MiB, 2 passes, 1 lane), built into Node (>= 24.7):
// no native add-on to install. Stored as a PHC string so parameters can be raised later.
const MEMORY_KIB = 19_456;
const PASSES = 2;
const PARALLELISM = 1;
const TAG_LENGTH = 32;

function derive(password: string, salt: Buffer, params: { m: number; t: number; p: number }) {
  const parameters: Argon2Parameters = {
    message: password,
    nonce: salt,
    memory: params.m,
    passes: params.t,
    parallelism: params.p,
    tagLength: TAG_LENGTH,
  };
  return new Promise<Buffer>((resolve, reject) =>
    argon2('argon2id', parameters, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

@Injectable()
export class PasswordHasher {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await derive(password, salt, { m: MEMORY_KIB, t: PASSES, p: PARALLELISM });
    const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');
    return `$argon2id$v=19$m=${MEMORY_KIB},t=${PASSES},p=${PARALLELISM}$${b64(salt)}$${b64(key)}`;
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const match = PHC.exec(stored);
    if (!match) return false;
    const [, m, t, p, salt, expected] = match as unknown as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const expectedKey = Buffer.from(expected, 'base64');
    const key = await derive(password, Buffer.from(salt, 'base64'), { m: +m, t: +t, p: +p });
    return key.length === expectedKey.length && timingSafeEqual(key, expectedKey);
  }

  /** Spends the same time as a real check, so unknown accounts cannot be detected by timing. */
  async verifyDummy(password: string): Promise<void> {
    await derive(password, Buffer.alloc(16), { m: MEMORY_KIB, t: PASSES, p: PARALLELISM });
  }
}
