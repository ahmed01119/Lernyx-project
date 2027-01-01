import { BunnyStream, signedFolderUrl } from './bunny-stream.js';

describe('signedFolderUrl', () => {
  it('signs as Bunny does', () => {
    // `path_only` in e2e/vectors.json of BunnyWay/BunnyCDN.TokenAuthentication (read 2027-01-01).
    const url = signedFolderUrl(
      'https://token-tester.b-cdn.net',
      '/abc',
      '/300kb.jpg',
      'SecurityKey',
      1598024587,
    );
    expect(url).toBe(
      'https://token-tester.b-cdn.net/bcdn_token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ' +
        '&token_path=%2Fabc&expires=1598024587/abc/300kb.jpg',
    );
  });

  it('opens one video only, for a while', () => {
    const bunny = new BunnyStream({
      libraryId: '1',
      apiKey: 'api',
      host: 'vz-1.b-cdn.net',
      tokenKey: 'secret',
    });
    const url = bunny.playUrl('7f1c', 60, 1_000_000);
    expect(url).toMatch(
      /^https:\/\/vz-1\.b-cdn\.net\/bcdn_token=HS256-[\w-]{43}&token_path=%2F7f1c%2F&expires=1060\/7f1c\/playlist\.m3u8$/,
    );
    expect(url).not.toContain('secret');
  });
});
