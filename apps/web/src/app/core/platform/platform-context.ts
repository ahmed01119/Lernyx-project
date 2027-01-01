import { HttpClient } from '@angular/common/http';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { computed, inject, Injectable, PLATFORM_ID, REQUEST, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { PLATFORM_COLORS, type PlatformBrand, type PlatformHost } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../api/api-error';
import { NATIVE_APP } from '../native/native-app';

const STYLE_ID = 'lx-platform-colors';

/** `#rrggbb` with an opacity, for the soft accent. */
function withAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** The accent tokens of styles.css in the platform's colour, for light and dark mode. */
export function platformColorsCss(color: PlatformBrand['color']): string {
  const c = PLATFORM_COLORS[color];
  return (
    `html:root{--lx-accent:${c.light};--lx-on-accent:#ffffff;--lx-accent-text:${c.text};` +
    `--lx-accent-soft:${withAlpha(c.light, 0.1)};--lx-accent-deep:${c.text}}` +
    `html:root.dark{--lx-accent:${c.dark};--lx-on-accent:${c.onDark};--lx-accent-text:${c.dark};` +
    `--lx-accent-soft:${withAlpha(c.dark, 0.14)};--lx-accent-deep:${c.light}}`
  );
}

/**
 * Which site this is (M2.5b): Lernova itself, or a teacher's own platform at `<address>.<domain>`.
 * Asked once on start-up, on the server and in the browser. On a platform the page takes its
 * colour, name and logo; an old address or a stopped platform sends the visitor on.
 */
@Injectable({ providedIn: 'root' })
export class PlatformContext {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly title = inject(Title);
  private readonly native = inject(NATIVE_APP);
  private readonly request = inject(REQUEST, { optional: true });
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly answer = signal<PlatformHost>({ kind: 'MAIN' });
  /** The platform, when this is one. */
  readonly brand = computed(() => {
    const a = this.answer();
    return a.kind === 'PLATFORM' ? a.platform : null;
  });
  /** A platform that was stopped or left the plan: every page says so (D86 decision 7). */
  readonly ended = computed(() => {
    const a = this.answer();
    return a.kind === 'ENDED' ? a : null;
  });
  /** `<address>.<domain>` with no platform behind it: every page is "not found". */
  readonly unknown = computed(() => this.answer().kind === 'UNKNOWN');

  async load(): Promise<void> {
    // The phone app is Lernova's own (D124 rule 5).
    if (this.native) return;
    const host = this.host();
    if (!host) return;
    let answer: PlatformHost;
    try {
      answer = (
        await firstValueFrom(
          this.http.get<{ data: PlatformHost }>(`${API}/public/platform`, { params: { host } }),
        )
      ).data;
    } catch {
      // The API cannot be reached: the page shows as Lernova and its own calls report the error.
      return;
    }
    this.answer.set(answer);
    if (answer.kind === 'MOVED' && this.browser) {
      // The web server forwards on a full load; this covers a page already open.
      const { pathname, search, hash } = location;
      location.replace(answer.keepPath ? answer.to + pathname + search + hash : answer.to);
      // Nothing is drawn while the browser leaves.
      await new Promise<never>(() => undefined);
    }
    if (answer.kind === 'PLATFORM') this.apply(answer.platform);
  }

  private host(): string {
    if (this.browser) return location.host;
    return this.request ? new URL(this.request.url).host : '';
  }

  /** Colour, tab title and tab icon; written into the page on the server too. */
  private apply(brand: PlatformBrand): void {
    const doc = this.document;
    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
      doc.head.appendChild(style);
    }
    style.textContent = platformColorsCss(brand.color);
    this.title.setTitle(brand.name);
    const icon = doc.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon && brand.logoUrl) {
      icon.type = 'image/png';
      icon.href = brand.logoUrl;
    }
  }
}
