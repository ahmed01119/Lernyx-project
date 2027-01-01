import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, type NavigationError, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { PageRecovery } from './page-recovery';

const LOST = new TypeError('Failed to fetch dynamically imported module: https://x/chunk-A.js');

describe('PageRecovery', () => {
  const events = new Subject<unknown>();
  const navigateByUrl = vi.fn();
  const fetch = vi.fn();
  const assign = vi.fn();
  const kept = new Map<string, string>();

  function start() {
    vi.useFakeTimers();
    vi.resetAllMocks();
    kept.clear();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: { events, navigateByUrl, currentNavigation: () => ({ extras: {} }) },
        },
        {
          provide: DOCUMENT,
          useValue: {
            querySelectorAll: () => [],
            defaultView: {
              fetch,
              location: { assign },
              sessionStorage: {
                getItem: (k: string) => kept.get(k) ?? null,
                setItem: (k: string, v: string) => kept.set(k, v),
              },
            },
          },
        },
      ],
    });
    const recovery = TestBed.inject(PageRecovery);
    /** One try of an address that fails. */
    const fail = (url: string, error: unknown = LOST) => {
      events.next(new NavigationStart(1, url));
      recovery.onError({ url, error } as NavigationError);
    };
    navigateByUrl.mockImplementation((url: string) => {
      fail(url);
      return Promise.reject(LOST);
    });
    return { recovery, fail };
  }

  afterEach(() => vi.useRealTimers());

  it('asks once more, and is done when the page opens', async () => {
    const { recovery, fail } = start();
    navigateByUrl.mockImplementation((url: string) => {
      events.next(new NavigationStart(2, url));
      events.next(new NavigationEnd(2, url, url));
      return Promise.resolve(true);
    });
    fail('/auth/verify');
    await vi.advanceTimersByTimeAsync(2000);
    expect(navigateByUrl).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(recovery.stuck()).toBeNull();
  });

  it('opens the page afresh when its file is gone, and not in circles', async () => {
    const { recovery, fail } = start();
    fetch.mockResolvedValue({ ok: true });
    fail('/learn');
    await vi.advanceTimersByTimeAsync(2000);
    expect(assign).toHaveBeenCalledExactlyOnceWith('/learn');

    fail('/learn');
    await vi.advanceTimersByTimeAsync(2000);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(recovery.stuck()).toBe('/learn');
  });

  it('says so when nothing answers, and tries when asked', async () => {
    const { recovery, fail } = start();
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    fail('/learn');
    await vi.advanceTimersByTimeAsync(2000);
    expect(assign).not.toHaveBeenCalled();
    expect(recovery.stuck()).toBe('/learn');

    fetch.mockResolvedValue({ ok: true });
    recovery.again();
    await vi.advanceTimersByTimeAsync(0);
    expect(assign).toHaveBeenCalledWith('/learn');
  });

  it('leaves the person alone when they went elsewhere, and other errors to others', async () => {
    const { recovery, fail } = start();
    fail('/learn');
    events.next(new NavigationStart(2, '/books'));
    await vi.advanceTimersByTimeAsync(2000);
    fail('/learn', new Error('something else'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(recovery.stuck()).toBeNull();
  });
});
