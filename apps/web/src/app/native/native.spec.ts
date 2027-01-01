import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiInterceptor } from '../core/api/api.interceptor';
import { AuthService } from '../core/auth/auth.service';
import { appHome } from '../core/auth/guards';
import { provideTexts } from '../core/i18n/provide-texts';
import { NATIVE_APP, type NativeApp } from '../core/native/native-app';
import { AppGate } from './app-gate';
import { phoneLabel } from './capacitor-app';
import { nativeInterceptor, withOrigin } from './native.interceptor';
import { isFirstPage } from './phone-frame';

const API = 'https://api.example';

/** The app on a phone whose secure storage holds `token`. */
function phone(token: string | null) {
  const store = { token };
  const native: NativeApp = {
    platform: 'IOS',
    version: '1.2.3',
    apiOrigin: API,
    device: { id: 'd'.repeat(32), label: 'Lernova · iPhone' },
    readToken: () => Promise.resolve(store.token),
    saveToken: (t) => Promise.resolve(void (store.token = t)),
    openOutside: () => Promise.resolve(),
    push: null,
    setScreen: () => Promise.resolve(),
    cameraAllowed: () => Promise.resolve(true),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: NATIVE_APP, useValue: native },
      provideRouter([]),
      provideTexts(),
      provideHttpClient(withInterceptors([apiInterceptor, nativeInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  return {
    store,
    http: TestBed.inject(HttpTestingController),
    auth: TestBed.inject(AuthService),
    gate: TestBed.inject(AppGate),
  };
}
const tick = () => new Promise((r) => setTimeout(r));
const session = {
  status: 'AUTHENTICATED',
  accessToken: 'access',
  accessTokenExpiresAt: '2099-01-01T00:00:00Z',
  refreshToken: 'new',
  user: { id: 'u', locale: 'ar', roles: ['STUDENT'] },
};

describe('the session on a phone', () => {
  it('is resumed with the stored token, which is replaced', async () => {
    const { store, http, auth, gate } = phone('old');
    const entered = gate.enter();
    await tick();
    const call = http.expectOne(`${API}/api/v1/auth/refresh`);
    expect(call.request.body).toEqual({ refreshToken: 'old' });
    expect(call.request.withCredentials).toBe(false);
    expect(call.request.headers.get('x-app-platform')).toBe('IOS');
    expect(call.request.headers.get('x-app-version')).toBe('1.2.3');
    call.flush({ data: session });
    await entered;
    expect(store.token).toBe('new');
    expect(auth.status()).toBe('authenticated');
    expect(gate.state()).toBe('open');
  });

  it('outlives a lost connection and a busy server', async () => {
    const { store, http, auth, gate } = phone('old');
    for (const fail of ['offline', 'busy']) {
      const entered = gate.enter();
      await tick();
      const call = http.expectOne(`${API}/api/v1/auth/refresh`);
      if (fail === 'offline') call.error(new ProgressEvent('error'));
      else call.flush(null, { status: 503, statusText: 'Busy' });
      await entered;
      expect(store.token).toBe('old');
      expect(auth.status()).toBe('unknown');
      expect(gate.state()).toBe('offline');
    }
  });

  it('ends when the server says so', async () => {
    const { store, http, auth, gate } = phone('old');
    const entered = gate.enter();
    await tick();
    http
      .expectOne(`${API}/api/v1/auth/refresh`)
      .flush({ code: 'AUTH_SESSION_REVOKED' }, { status: 401, statusText: 'No' });
    await entered;
    expect(store.token).toBeNull();
    expect(auth.status()).toBe('anonymous');
    expect(gate.state()).toBe('open');
  });

  it('stands behind an update when the app is too old, and is kept', async () => {
    const { store, http, gate } = phone('old');
    const entered = gate.enter();
    await tick();
    http
      .expectOne(`${API}/api/v1/auth/refresh`)
      .flush({ code: 'APP_UPDATE_REQUIRED' }, { status: 426, statusText: 'Old' });
    await entered;
    expect(gate.state()).toBe('update');
    expect(store.token).toBe('old');
  });
});

describe('answers inside the app', () => {
  it('get the address of the API before their files', async () => {
    const { http } = phone(null);
    const answer = firstValueFrom(TestBed.inject(HttpClient).get('/api/v1/me'));
    http
      .expectOne(`${API}/api/v1/me`)
      .flush({ data: [{ url: '/api/v1/media/local/file/x', title: 'a /api/v1/ b', at: null }] });
    expect(await answer).toEqual({
      data: [{ url: `${API}/api/v1/media/local/file/x`, title: 'a /api/v1/ b', at: null }],
    });
  });

  it('are left alone otherwise', () => {
    expect(withOrigin(3, API)).toBe(3);
    expect(withOrigin('https://cdn.example/x', API)).toBe('https://cdn.example/x');
    expect(withOrigin(undefined, API)).toBeUndefined();
  });
});

describe('the phone app', () => {
  it('opens for students and parents, and sends the others to the website', () => {
    expect(appHome(['STUDENT', 'TEACHER'])).toBe('/learn');
    expect(appHome(['PARENT'])).toBe('/family');
    expect(appHome(['TEACHER'])).toBe('/website-only');
    expect(appHome([])).toBe('/website-only');
  });

  it('leaves on the back button only from a first page', () => {
    expect(isFirstPage('/learn')).toBe(true);
    expect(isFirstPage('/auth/login?next=%2Flearn')).toBe(true);
    expect(isFirstPage('/learn/library')).toBe(false);
  });

  it('names the phone for the list of devices', () => {
    const android = (rest: string) => `Mozilla/5.0 (Linux; Android 16; ${rest}) AppleWebKit/537`;
    expect(phoneLabel('ANDROID', android('Pixel 9a Build/BP2A; wv'))).toBe('Lernova · Pixel 9a');
    expect(phoneLabel('ANDROID', android('SM-A155F'))).toBe('Lernova · SM-A155F');
    expect(phoneLabel('ANDROID', android('K'))).toBe('Lernova · Android');
    expect(phoneLabel('IOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)')).toBe('Lernova · iPhone');
  });
});
