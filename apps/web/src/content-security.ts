import { createHash } from 'node:crypto';

// What a page of Lernova may load and run (M12.1, D126). If text somebody typed ever reached a page
// as code, the browser would refuse to run it: only our own files run, and the inline scripts below.

/**
 * The one inline script Angular's server adds, to switch a page's full stylesheet on. A copy, so
 * that its hash is known before any page is drawn; content-security.spec.ts compares it with the
 * installed packages.
 */
export const STYLESHEET_SWITCH =
  "document.querySelectorAll('link[data-beasties-media]').forEach(function(l){" +
  "l.media=l.getAttribute('data-beasties-media');l.removeAttribute('data-beasties-media')})";

const INLINE_SCRIPT = /<script>([\s\S]*?)<\/script[^>]*>/gi;

/** The inline scripts of an index file, as built. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT)].map((match) => match[1]);
}

const hashOf = (script: string) =>
  `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;

/** `wss://x.example` and `https://x.example`: LiveKit is asked over both. */
function liveSources(url: string | undefined): string[] {
  if (!url || !URL.canParse(url)) return [];
  const { protocol, host, hostname } = new URL(url);
  const secure = protocol === 'wss:' || protocol === 'https:';
  // LiveKit Cloud sends each person to a server near them, under the same domain.
  const at = hostname.endsWith('.livekit.cloud') ? '*.livekit.cloud' : host;
  return secure ? [`wss://${at}`, `https://${at}`] : [`ws://${at}`, `http://${at}`];
}

function reportSource(dsn: string | undefined): string[] {
  return dsn && URL.canParse(dsn) ? [new URL(dsn).origin] : [];
}

export interface OutsideServices {
  livekitUrl?: string;
  sentryDsn?: string;
  /** The video service's host name (M12.3c). */
  videoHost?: string;
}

/** A host name alone: anything else would let pages reach more than the videos. */
function videoSource(host: string | undefined): string[] {
  return host && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? [`https://${host}`] : [];
}

/** The Content-Security-Policy of every page. */
export function contentSecurityPolicy(scripts: string[], outside: OutsideServices = {}): string {
  const rules: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...new Set(scripts.map(hashOf))],
    // Angular writes a component's styles, and sizes such as a progress bar's, into the page.
    'style-src': ["'self'", "'unsafe-inline'"],
    // blob: a picture chosen but not sent yet, and pictures only a signed-in person may fetch.
    'img-src': ["'self'", 'data:', 'blob:'],
    'media-src': ["'self'", 'blob:', ...videoSource(outside.videoHost)],
    'connect-src': [
      "'self'",
      ...videoSource(outside.videoHost),
      ...liveSources(outside.livekitUrl),
      ...reportSource(outside.sentryDsn),
    ],
    // blob: the clock that draws a recorded class while the teacher is in another tab.
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(rules)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}
