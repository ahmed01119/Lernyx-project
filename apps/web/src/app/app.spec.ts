import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { App } from './app';
import { ApiError, toApiError } from './core/api/api-error';
import { describeUserAgent, webDevice } from './core/auth/device';

describe('App', () => {
  it('creates the root component', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideTransloco({ config: { availableLangs: ['ar', 'en'], defaultLang: 'ar' } }),
      ],
    }).compileComponents();
    expect(TestBed.createComponent(App).componentInstance).toBeTruthy();
  });
});

describe('toApiError', () => {
  it('keeps the code and field errors of a Problem Details body', () => {
    const error = toApiError(
      new HttpErrorResponse({
        status: 400,
        error: { code: 'VALIDATION_FAILED', errors: [{ field: 'identifier', code: 'TAKEN' }] },
      }),
    );
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.fieldCode('identifier')).toBe('TAKEN');
    expect(error.messageKey).toBe('errors.VALIDATION_FAILED');
  });

  it('maps a failed connection to NETWORK, a down server to SERVICE_UNAVAILABLE, others to INTERNAL_ERROR', () => {
    expect(toApiError(new HttpErrorResponse({ status: 0 })).code).toBe('NETWORK');
    expect(toApiError(new HttpErrorResponse({ status: 502, error: 'Bad gateway' })).code).toBe(
      'SERVICE_UNAVAILABLE',
    );
    expect(toApiError(new HttpErrorResponse({ status: 500, error: 'boom' })).code).toBe(
      'INTERNAL_ERROR',
    );
    expect(toApiError(new Error('boom'))).toBeInstanceOf(ApiError);
  });
});

describe('device', () => {
  it('describes common browsers', () => {
    const chromeWindows =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
    const edge = `${chromeWindows} Edg/140.0`;
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(describeUserAgent(chromeWindows)).toBe('Chrome on Windows');
    expect(describeUserAgent(edge)).toBe('Edge on Windows');
    expect(describeUserAgent(iphone)).toBe('Safari on iOS');
  });

  it('creates the device id once and reuses it', () => {
    localStorage.clear();
    const first = webDevice(localStorage, 'x');
    const second = webDevice(localStorage, 'x');
    expect(first.id).toHaveLength(32);
    expect(second.id).toBe(first.id);
    expect(first.platform).toBe('WEB');
  });
});
