import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { readLogo } from './logo-image.js';

const picture = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 80, b: 200, alpha: 0.5 } },
  })
    .png()
    .toBuffer();

describe('readLogo', () => {
  it('keeps a square as a 512 PNG, transparency included', async () => {
    const kept = await readLogo(await picture(800, 800));
    expect(kept).not.toBeNull();
    const meta = await sharp(kept!).metadata();
    expect(meta).toMatchObject({ width: 512, height: 512, format: 'png', hasAlpha: true });
  });

  it('refuses what is not a square, too small, or not a picture', async () => {
    expect(await readLogo(await picture(800, 500))).toBeNull();
    expect(await readLogo(await picture(200, 200))).toBeNull();
    expect(await readLogo(new TextEncoder().encode('<svg onload="x()"></svg>'))).toBeNull();
  });
});
