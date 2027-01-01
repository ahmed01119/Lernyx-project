import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { vi } from 'vitest';
import { ApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { NATIVE_APP } from '../../core/native/native-app';
import { DownloadData } from './download-data';

describe('DownloadData', () => {
  const myData = vi.fn();
  const openOutside = vi.fn();

  async function show() {
    myData.mockReset();
    openOutside.mockReset();
    await TestBed.configureTestingModule({
      imports: [
        DownloadData,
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
        { provide: AuthService, useValue: { myData } },
        { provide: NATIVE_APP, useValue: { apiOrigin: 'https://lernova.example', openOutside } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DownloadData);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const press = async (selector: string) => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
      await fixture.whenStable();
    };
    await press('button');
    const input = el.querySelector<HTMLInputElement>('#data-password')!;
    input.value = 'my-password';
    input.dispatchEvent(new Event('input'));
    return { el, press, fixture };
  }

  it('asks for the password, then hands the file to the phone, again if need be', async () => {
    const { el, press, fixture } = await show();
    myData.mockResolvedValue('/api/v1/me/data/secret');
    await press('button[type=submit]');
    await vi.waitFor(() => expect(openOutside).toHaveBeenCalledTimes(1));
    expect(myData).toHaveBeenCalledWith('my-password');
    expect(openOutside).toHaveBeenCalledWith('https://lernova.example/api/v1/me/data/secret');
    await fixture.whenStable();
    expect(el.querySelector('#data-password')).toBeNull();
    await press('button');
    expect(openOutside).toHaveBeenCalledTimes(2);
  });

  it('stays at the password when the server refuses', async () => {
    const { el, press, fixture } = await show();
    myData.mockRejectedValue(new ApiError('ACCOUNT_DATA_ONCE_A_DAY', 429));
    await press('button[type=submit]');
    await vi.waitFor(() => expect(myData).toHaveBeenCalled());
    await fixture.whenStable();
    expect(openOutside).not.toHaveBeenCalled();
    expect(el.querySelector('#data-password')).not.toBeNull();
  });
});
