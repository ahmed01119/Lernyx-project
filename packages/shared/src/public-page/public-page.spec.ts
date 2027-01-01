import { describe, expect, it } from 'vitest';
import {
  detectPhotoType,
  normalizeSocialLink,
  publicPageSchema,
  whatsappUrl,
} from './public-page.schemas.js';

const empty = { facebook: '', youtube: '', tiktok: '', telegram: '' };

describe('social links', () => {
  it('accepts the usual ways of writing a page address', () => {
    expect(normalizeSocialLink('facebook', 'facebook.com/mr.hany')).toBe(
      'https://facebook.com/mr.hany',
    );
    expect(normalizeSocialLink('facebook', 'https://www.facebook.com/mr.hany/')).toBe(
      'https://facebook.com/mr.hany/',
    );
    expect(normalizeSocialLink('facebook', 'http://m.facebook.com/profile.php?id=1')).toBe(
      'https://facebook.com/profile.php?id=1',
    );
    expect(normalizeSocialLink('youtube', 'youtube.com/@MrHany')).toBe(
      'https://youtube.com/@MrHany',
    );
    expect(normalizeSocialLink('tiktok', 'https://www.tiktok.com/@mr.hany')).toBe(
      'https://tiktok.com/@mr.hany',
    );
    expect(normalizeSocialLink('telegram', 't.me/mrhany')).toBe('https://t.me/mrhany');
  });

  it('refuses other sites, bare sites and tricks', () => {
    expect(normalizeSocialLink('facebook', 'youtube.com/@x')).toBeNull();
    expect(normalizeSocialLink('facebook', 'facebook.com')).toBeNull();
    expect(normalizeSocialLink('facebook', 'facebook.com.evil.example/x')).toBeNull();
    expect(normalizeSocialLink('facebook', 'javascript:alert(1)')).toBeNull();
    expect(normalizeSocialLink('facebook', 'https://user@facebook.com/x')).toBeNull();
    expect(normalizeSocialLink('telegram', 'hello there')).toBeNull();
  });
});

describe('page form', () => {
  it('stores empty fields as nothing and cleans the number', () => {
    const v = publicPageSchema.parse({
      version: 1,
      headline: '  ',
      bio: '',
      whatsapp: '010 1234 5678',
      links: { ...empty, telegram: 't.me/x' },
    });
    expect(v).toMatchObject({ headline: null, bio: null, whatsapp: '+201012345678' });
    expect(v.links).toEqual({
      facebook: null,
      youtube: null,
      tiktok: null,
      telegram: 'https://t.me/x',
    });
  });

  it('names the field that is wrong', () => {
    const r = publicPageSchema.safeParse({
      version: 1,
      headline: 'x'.repeat(81),
      bio: '',
      whatsapp: '12345',
      links: { ...empty, youtube: 'facebook.com/x' },
    });
    const issues = r.error?.issues.map((i) => `${i.path.join('.')}:${i.message}`);
    expect(issues).toEqual([
      'headline:TOO_LONG',
      'whatsapp:INVALID_PHONE',
      'links.youtube:INVALID_LINK',
    ]);
  });

  it('builds the WhatsApp address', () => {
    expect(whatsappUrl('+201012345678')).toBe('https://wa.me/201012345678');
  });
});

describe('photo type', () => {
  it('reads the first bytes', () => {
    expect(detectPhotoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectPhotoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'image/png',
    );
    expect(detectPhotoType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(detectPhotoType(new TextEncoder().encode('<svg xmlns='))).toBeNull();
  });
});
