import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { contentSecurityPolicy, inlineScripts, STYLESHEET_SWITCH } from './content-security';

const rule = (policy: string, name: string) =>
  policy
    .split('; ')
    .find((one) => one.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe('content security policy', () => {
  it('runs our own files and the inline scripts of the page, nothing else', () => {
    const html = '<script src="/a.js"></script><script>one()</script>\n<script>two()</script>';
    expect(inlineScripts(html)).toEqual(['one()', 'two()']);
    const scripts = rule(contentSecurityPolicy(['one()', 'one()']), 'script-src');
    expect(scripts).toMatch(/^'self' 'sha256-[A-Za-z0-9+/]{43}='$/);
    expect(scripts).not.toContain('unsafe');
  });

  it('knows the script Angular adds to the pages it draws', () => {
    // @angular/ssr takes it from beasties, which writes the attribute's name in from a constant.
    const ssr = createRequire(`${process.cwd()}/package.json`).resolve('@angular/ssr');
    const source = readFileSync(createRequire(ssr).resolve('beasties/runtime'), 'utf8');
    const name = /DEFERRED_MEDIA_ATTR = "([^"]+)"/.exec(source)?.[1];
    const script = /DEFERRED_MEDIA_SCRIPT = `([^`]+)`/.exec(source)?.[1];
    expect(script?.replaceAll('${DEFERRED_MEDIA_ATTR}', name ?? '')).toBe(STYLESHEET_SWITCH);
  });

  it('lets a class reach its server, and only that one', () => {
    const connect = (livekitUrl?: string, sentryDsn?: string) =>
      rule(contentSecurityPolicy([], { livekitUrl, sentryDsn }), 'connect-src');
    expect(connect()).toBe("'self'");
    expect(connect('not a url')).toBe("'self'");
    expect(connect('wss://lernova.livekit.cloud')).toBe(
      "'self' wss://*.livekit.cloud https://*.livekit.cloud",
    );
    expect(connect('wss://live.example.com')).toBe(
      "'self' wss://live.example.com https://live.example.com",
    );
    expect(connect('ws://127.0.0.1:7880')).toBe("'self' ws://127.0.0.1:7880 http://127.0.0.1:7880");
    expect(connect(undefined, 'https://key@o1.ingest.de.sentry.io/42')).toBe(
      "'self' https://o1.ingest.de.sentry.io",
    );
  });

  it('lets videos come from the service that sends them, by its host name only', () => {
    const videos = (videoHost?: string) => {
      const policy = contentSecurityPolicy([], { videoHost });
      return [rule(policy, 'media-src'), rule(policy, 'connect-src')];
    };
    expect(videos()).toEqual(["'self' blob:", "'self'"]);
    expect(videos('vz-1a2b-3c4.b-cdn.net')).toEqual([
      "'self' blob: https://vz-1a2b-3c4.b-cdn.net",
      "'self' https://vz-1a2b-3c4.b-cdn.net",
    ]);
    for (const wrong of ['*', 'a.b *', 'https://a.b', '*.b-cdn.net']) {
      expect(videos(wrong)).toEqual(["'self' blob:", "'self'"]);
    }
  });
});
