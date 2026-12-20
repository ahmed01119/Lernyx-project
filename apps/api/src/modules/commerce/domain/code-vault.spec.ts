import { normalizeCode } from '@edu/shared';
import { CodeVault } from './code-vault.js';

describe('CodeVault', () => {
  const vault = new CodeVault('k'.repeat(40));

  it('makes codes a student can type back', () => {
    const codes = new Set(Array.from({ length: 500 }, () => vault.make()));
    expect(codes.size).toBe(500);
    for (const code of codes) expect(normalizeCode(code)).toBe(code);
  });

  it('finds a code by a keyed hash that depends on the key', () => {
    const code = vault.make();
    expect(vault.hash(code)).toBe(vault.hash(code));
    expect(vault.hash(code)).not.toContain(code);
    expect(new CodeVault('j'.repeat(40)).hash(code)).not.toBe(vault.hash(code));
  });

  it('keeps an encrypted copy that opens back to the code', () => {
    const code = vault.make();
    const sealed = vault.seal(code);
    expect(sealed).not.toContain(code);
    expect(vault.open(sealed)).toBe(code);
  });
});
