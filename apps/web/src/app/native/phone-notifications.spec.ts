import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { CurrentUser } from '@edu/shared';
import { vi } from 'vitest';
import { AuthService } from '../core/auth/auth.service';
import { provideTexts } from '../core/i18n/provide-texts';
import { NATIVE_APP, type NativeApp, type PhonePush } from '../core/native/native-app';
import { PhoneNotifications } from './phone-notifications';

const URL = '/api/v1/me/push';
const student = { id: 'u', locale: 'ar', roles: ['STUDENT'] } as unknown as CurrentUser;
const tick = () => new Promise((r) => setTimeout(r));

function phone(permission: Awaited<ReturnType<PhonePush['permission']>>, agrees = true) {
  let refusals = 0;
  const at = { permission, off: false, opened: (_: string | null) => undefined as void };
  const push = {
    permission: vi.fn(() => Promise.resolve(at.permission)),
    ask: vi.fn(() => {
      // As on Android, which can be asked twice.
      at.permission = agrees ? 'granted' : ++refusals < 2 ? 'prompt' : 'denied';
      return Promise.resolve(agrees);
    }),
    register: vi.fn(() => Promise.resolve('installation-1')),
    turnedOff: () => Promise.resolve(at.off),
    setTurnedOff: (off: boolean) => Promise.resolve(void (at.off = off)),
    onOpened: (then: (id: string | null) => void) => void (at.opened = then),
    onReceived: () => undefined,
    clear: vi.fn(() => Promise.resolve()),
  } satisfies PhonePush;
  TestBed.configureTestingModule({
    providers: [
      { provide: NATIVE_APP, useValue: { push } as unknown as NativeApp },
      provideRouter([]),
      provideTexts(),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const service = TestBed.inject(PhoneNotifications);
  const auth = TestBed.inject(AuthService);
  const signIn = async (user = student, available = true) => {
    auth.user.set(user);
    TestBed.tick();
    await tick();
    for (const call of http.match(URL)) call.flush({ data: { available } });
    await tick();
    await tick();
  };
  return { at, push, http, service, auth, signIn };
}

describe('notifications on the phone', () => {
  it('are asked for after signing in, then sent to this phone', async () => {
    const { push, http, service, signIn } = phone('prompt');
    TestBed.tick();
    await tick();
    expect(push.permission).not.toHaveBeenCalled();
    await signIn();
    expect(push.ask).toHaveBeenCalledOnce();
    const call = http.expectOne({ url: URL, method: 'PUT' });
    expect(call.request.body).toEqual({ installationId: 'installation-1', locale: 'ar' });
    call.flush(null);
    await tick();
    expect(service.state()).toBe('on');
  });

  it('are not asked for when the server has none, or a teacher signed in', async () => {
    const { push, service, signIn } = phone('prompt');
    await signIn({ ...student, roles: ['TEACHER'] });
    await signIn(student, false);
    expect(push.ask).not.toHaveBeenCalled();
    expect(service.state()).toBe('none');
  });

  it('are asked for once, then only by the button, until the phone blocks them', async () => {
    const { push, http, service, signIn } = phone('prompt', false);
    await signIn();
    expect(service.state()).toBe('off');
    const again = service.refresh();
    await tick();
    http.expectOne(URL).flush({ data: { available: true } });
    await again;
    expect(push.ask).toHaveBeenCalledOnce();
    await service.turnOn();
    expect(push.ask).toHaveBeenCalledTimes(2);
    expect(service.state()).toBe('blocked');
    expect(push.register).not.toHaveBeenCalled();
  });

  it('stay off once turned off, until turned on', async () => {
    const { at, push, http, service, signIn } = phone('granted');
    at.off = true;
    await signIn();
    expect(service.state()).toBe('off');
    expect(push.register).not.toHaveBeenCalled();

    const on = service.turnOn();
    await tick();
    http.expectOne({ url: URL, method: 'PUT' }).flush(null);
    await on;
    expect(at.off).toBe(false);

    const off = service.turnOff();
    await tick();
    http.expectOne({ url: URL, method: 'DELETE' }).flush(null);
    await off;
    expect(at.off).toBe(true);
    expect(service.state()).toBe('off');
  });

  it('open where the API says, or the list when it does not know the notification', async () => {
    const { at, http, signIn } = phone('none');
    await signIn();
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    at.opened('n1');
    http.expectOne('/api/v1/me/notifications/n1/open').flush({ data: { link: '/t/hany/c/1' } });
    await tick();
    expect(go).toHaveBeenLastCalledWith('/t/hany/c/1');
    at.opened('n2');
    http
      .expectOne('/api/v1/me/notifications/n2/open')
      .flush({ code: 'NOT_FOUND' }, { status: 404, statusText: 'No' });
    await tick();
    expect(go).toHaveBeenLastCalledWith('/learn/notifications');
  });

  it('leave the phone with whoever signs out', async () => {
    const { push, auth, signIn } = phone('none');
    await signIn();
    auth.clear();
    TestBed.tick();
    expect(push.clear).toHaveBeenCalledOnce();
  });
});
