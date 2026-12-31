import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import type { CurrentUser } from '@edu/shared';
import { vi } from 'vitest';
import { ApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { SUPPORT_EMAIL } from '../../core/support-email';
import { NotificationsApi } from '../notifications/notifications.api';
import { DeleteAccount } from './delete-account';

describe('DeleteAccount', () => {
  const closeAccount = vi.fn();
  const reset = vi.fn();

  async function show(roles: CurrentUser['roles'], owner = false) {
    closeAccount.mockReset();
    reset.mockReset();
    await TestBed.configureTestingModule({
      imports: [
        DeleteAccount,
        TranslocoTestingModule.forRoot({
          langs: { ar: {} },
          translocoConfig: {
            availableLangs: ['ar'],
            defaultLang: 'ar',
            missingHandler: { logMissingKey: false },
          },
        }),
      ],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { closeAccount } },
        { provide: NotificationsApi, useValue: { reset } },
        { provide: SUPPORT_EMAIL, useValue: 'help@example.com' },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DeleteAccount);
    fixture.componentRef.setInput('roles', roles);
    fixture.componentRef.setInput('owner', owner);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const press = async (selector: string) => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
      await fixture.whenStable();
    };
    const type = async (value: string) => {
      const input = el.querySelector<HTMLInputElement>('#delete-password')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    return { el, press, type };
  }

  it('says what is lost before it asks for the password', async () => {
    const { el, press } = await show(['STUDENT']);
    expect(el.querySelector('#delete-password')).toBeNull();
    await press('button');
    const lines = [...el.querySelectorAll('li')].map((li) => li.textContent.trim());
    expect(lines).toEqual(
      ['student', 'out', 'erased', 'kept'].map((l) => `account.delete.lose.${l}`),
    );
    await press('button[type=submit]');
    expect(closeAccount).not.toHaveBeenCalled();
  });

  it('closes, forgets the notifications and goes to signing in with the date', async () => {
    const { press, type } = await show(['STUDENT']);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    closeAccount.mockResolvedValue('2027-01-30T10:00:00.000Z');
    await press('button');
    await type('my-password');
    await press('button[type=submit]');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(closeAccount).toHaveBeenCalledWith('my-password');
    expect(reset).toHaveBeenCalled();
    expect(navigate.mock.calls[0]).toEqual([
      ['/auth/login'],
      { queryParams: { closed: '2027-01-30T10:00:00.000Z' }, replaceUrl: true },
    ]);
  });

  it('stays on the page when the server refuses', async () => {
    const { press, type } = await show(['PARENT']);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    closeAccount.mockRejectedValue(new ApiError('ACCOUNT_IS_ADMIN', 409));
    await press('button');
    await type('my-password');
    await press('button[type=submit]');
    await vi.waitFor(() => expect(closeAccount).toHaveBeenCalled());
    expect(navigate).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it('tells the owner of a workspace to write instead', async () => {
    const { el } = await show(['TEACHER'], true);
    expect(el.querySelector('button')).toBeNull();
    expect(el.querySelector('a')?.getAttribute('href')).toBe('mailto:help@example.com');
  });
});
