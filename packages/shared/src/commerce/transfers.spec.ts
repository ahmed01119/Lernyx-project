import { describe, expect, it } from 'vitest';
import {
  createTransferAccountSchema,
  normalizeReference,
  normalizeTransferAccount,
  rejectReceiptSchema,
} from './transfers.schemas.js';

describe('normalizeTransferAccount', () => {
  it('keeps a mobile number the way Egyptians write it', () => {
    expect(normalizeTransferAccount('VODAFONE_CASH', ' +20 101 234 5678')).toBe('01012345678');
    expect(normalizeTransferAccount('INSTAPAY', '٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
  });

  it('takes an InstaPay address for InstaPay only', () => {
    expect(normalizeTransferAccount('INSTAPAY', 'Hany.K@InstaPay')).toBe('hany.k@instapay');
    expect(normalizeTransferAccount('VODAFONE_CASH', 'hany@instapay')).toBeNull();
    expect(normalizeTransferAccount('INSTAPAY', 'hany@gmail.com')).toBeNull();
    expect(normalizeTransferAccount('VODAFONE_CASH', '12345')).toBeNull();
  });

  it('points at the account field', () => {
    const result = createTransferAccountSchema.safeParse({
      method: 'VODAFONE_CASH',
      account: '123',
      holderName: 'Hany',
    });
    expect(result.error?.issues).toMatchObject([{ path: ['account'], message: 'INVALID_ACCOUNT' }]);
  });
});

describe('normalizeReference', () => {
  it('reads one number however it is typed', () => {
    expect(normalizeReference(' 5123 4567-8901 ')).toBe('512345678901');
    expect(normalizeReference('٥١٢٣٤٥٦٧٨٩٠١')).toBe('512345678901');
    expect(normalizeReference('ip8f2k9q')).toBe('IP8F2K9Q');
  });

  it('refuses what cannot be one', () => {
    for (const typed of ['', '12345', 'رقم العملية', '5'.repeat(41)]) {
      expect(normalizeReference(typed)).toBeNull();
    }
  });
});

describe('rejectReceiptSchema', () => {
  it('needs words for "other"', () => {
    expect(rejectReceiptSchema.safeParse({ version: 1, reason: 'UNCLEAR' }).success).toBe(true);
    expect(rejectReceiptSchema.safeParse({ version: 1, reason: 'OTHER', note: ' ' }).success).toBe(
      false,
    );
  });
});
