import sharp from 'sharp';
import { handInFileName, isLate, readHandInFile } from './hand-in-file.js';

describe('hand-in files (M3.5a)', () => {
  it('keeps a PDF as it is', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\n%%EOF\n');
    expect(await readHandInFile(pdf)).toEqual({ bytes: pdf, contentType: 'application/pdf' });
  });

  it('turns a picture into a JPEG no larger than 2400 px', async () => {
    const png = await sharp({
      create: { width: 3000, height: 1000, channels: 4, background: '#ff000080' },
    })
      .png()
      .toBuffer();
    const copy = await readHandInFile(new Uint8Array(png));
    expect(copy?.contentType).toBe('image/jpeg');
    const meta = await sharp(copy!.bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 2400, 800]);
  });

  it('refuses anything else', async () => {
    expect(await readHandInFile(new TextEncoder().encode('hello'))).toBeNull();
  });

  it('names files by their place and type', () => {
    expect(handInFileName(0, 'image/jpeg')).toBe('page-1.jpg');
    expect(handInFileName(2, 'application/pdf')).toBe('file-3.pdf');
  });

  it('is late only after a due time', () => {
    const due = new Date('2026-12-23T10:00:00Z');
    expect(isLate(null, new Date())).toBe(false);
    expect(isLate(due, new Date('2026-12-23T10:00:00Z'))).toBe(false);
    expect(isLate(due, new Date('2026-12-23T10:00:01Z'))).toBe(true);
  });
});
