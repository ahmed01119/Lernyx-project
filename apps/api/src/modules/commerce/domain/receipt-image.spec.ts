import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { FINGERPRINT_BITS } from '../infrastructure/commerce.schema.js';
import { type Fingerprint, MIN_MARKS, NEAR_COPY, readReceipt } from './receipt-image.js';

/** A receipt drawn like a transfer app's: same layout, different values. */
function receipt(amount: number, reference: string, sender: string): Promise<Buffer> {
  const lines = [`${amount} EGP`, 'Successful', `From ${sender}`, 'To hany@instapay', reference];
  const text = lines
    .map((line, i) => `<text x="90" y="${640 + i * 170}" font-size="56">${line}</text>`)
    .join('');
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2300">
        <rect width="1080" height="2300" fill="#fff"/><rect width="1080" height="420" fill="#5b2a86"/>
        <g font-family="sans-serif">${text}</g></svg>`,
    ),
  )
    .png()
    .toBuffer();
}

const count = (marks: string) => marks.split('1').length - 1;

/** What the database computes (`PaymentRepository.matches`). */
function apart(a: Fingerprint, b: Fingerprint): number {
  let missing = 0;
  for (let i = 0; i < a.marks.length; i++) {
    if (a.marks[i] === '1' && b.faint[i] === '0') missing++;
    if (b.marks[i] === '1' && a.faint[i] === '0') missing++;
  }
  return missing / Math.max(count(a.marks), count(b.marks));
}

describe('readReceipt', () => {
  it('keeps an upright JPEG of a sensible size without hidden data', async () => {
    const photo = await sharp({
      create: { width: 3000, height: 1500, channels: 3, background: '#888' },
    })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'secret-place' } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const kept = (await readReceipt(photo))!;
    const meta = await sharp(kept.bytes).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 1200, height: 2400 });
    expect(meta.exif).toBeUndefined();
    expect(kept.fingerprint.marks).toHaveLength(FINGERPRINT_BITS);
  });

  it('refuses what is not a picture', async () => {
    expect(await readReceipt(new TextEncoder().encode('%PDF-1.7 not a picture'))).toBeNull();
  });

  it('knows a saved-again receipt from another one of the same app', async () => {
    const first = await receipt(300, '512345678901', 'ahmed@instapay');
    const again = await sharp(first).resize(720).jpeg({ quality: 45 }).toBuffer();
    const other = await receipt(450, '598111042377', 'mona.s@instapay');
    const [a, b, c] = await Promise.all(
      [first, again, other].map(async (p) => (await readReceipt(p))!.fingerprint),
    );
    expect(count(a.marks)).toBeGreaterThan(MIN_MARKS);
    expect(apart(a, b)).toBeLessThan(NEAR_COPY);
    expect(apart(a, c)).toBeGreaterThan(NEAR_COPY);
  });
});
