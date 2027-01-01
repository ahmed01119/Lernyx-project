import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, type NavigationError, Router } from '@angular/router';

/** What Chrome, Firefox and Safari say when a page's own code did not arrive. */
const NOT_ARRIVED =
  /dynamically imported module|importing a module script failed|not a valid javascript mime type/i;

const WAIT_MS = 1000;
/** A page that was opened afresh and still fails is not opened afresh again for this long. */
const FRESH_MS = 60_000;
const FRESH_KEY = 'lx.fresh';

/**
 * Each page's code is a file of its own, asked for when the page opens. When it does not arrive the
 * press does nothing and the person is left where they were (M12.6). Either the connection dropped
 * for a moment, so it is asked for once more, which keeps what the last page knew; or a new version
 * was deployed and the file is gone, so the page is opened afresh. If nothing answers, the site says
 * so and waits for the person.
 */
@Injectable({ providedIn: 'root' })
export class PageRecovery {
  private readonly router = inject(Router);
  private readonly window = inject(DOCUMENT).defaultView;

  /** The address that did not open, once nothing more is tried. */
  readonly stuck = signal<string | null>(null);

  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The address being asked for the second time. */
  private retried: string | null = null;

  constructor() {
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        clearTimeout(this.timer);
        this.stuck.set(null);
        if (event.url !== this.retried) this.retried = null;
      } else if (event instanceof NavigationEnd) this.retried = null;
    });
  }

  /** For `withNavigationErrorHandler`. */
  onError({ url, error }: NavigationError): void {
    if (!this.window || !(error instanceof Error) || !NOT_ARRIVED.test(error.message)) return;
    if (this.retried === url) {
      this.retried = null;
      void this.openAfresh(url);
      return;
    }
    const extras = this.router.currentNavigation()?.extras;
    this.timer = setTimeout(() => {
      this.retried = url;
      // A second failure comes back to onError.
      this.router
        .navigateByUrl(url, { replaceUrl: extras?.replaceUrl, state: extras?.state })
        .catch(() => undefined);
    }, WAIT_MS);
  }

  again(): void {
    const url = this.stuck();
    if (url !== null) void this.openAfresh(url, true);
  }

  private async openAfresh(url: string, asked = false): Promise<void> {
    const window = this.window!;
    this.stuck.set(null);
    let going = true;
    const gone = this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart) going = false;
    });
    // Without this an empty browser error page would take the place of the site.
    const answers = await window
      .fetch('/healthz', { cache: 'no-store' })
      .then((answer) => answer.ok)
      .catch(() => false);
    gone.unsubscribe();
    if (!going) return;
    if (answers && (asked || !this.wasFresh(url))) {
      window.location.assign(url);
      return;
    }
    this.stuck.set(url);
  }

  private wasFresh(url: string): boolean {
    try {
      const store = this.window!.sessionStorage;
      const [at, last] = JSON.parse(store.getItem(FRESH_KEY) ?? '[0,""]') as [number, string];
      if (last === url && Date.now() - at < FRESH_MS) return true;
      store.setItem(FRESH_KEY, JSON.stringify([Date.now(), url]));
      return false;
    } catch {
      // No storage to remember in: better to ask the person than to go round in circles.
      return true;
    }
  }
}
