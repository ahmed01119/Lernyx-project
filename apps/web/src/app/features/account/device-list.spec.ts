import { TestBed } from '@angular/core/testing';
import type { DeviceSummary } from '@edu/shared';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { ApiError } from '../../core/api/api-error';
import { DeviceList } from './device-list';

const device = (id: string): DeviceSummary => ({
  id,
  platform: 'WEB',
  label: id,
  registeredAt: '2026-12-01T10:00:00Z',
  lastSeenAt: '2026-12-30T10:00:00Z',
  current: false,
});

function list(remove: ((id: string) => Promise<void>) | null) {
  TestBed.configureTestingModule({
    imports: [
      DeviceList,
      TranslocoTestingModule.forRoot({
        langs: { ar: {} },
        translocoConfig: { availableLangs: ['ar'], defaultLang: 'ar' },
      }),
    ],
  });
  const fixture = TestBed.createComponent(DeviceList);
  fixture.componentRef.setInput('devices', [device('old'), device('new')]);
  fixture.componentRef.setInput('remove', remove);
  const removed: string[] = [];
  fixture.componentInstance.removed.subscribe((id) => removed.push(id));
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  const press = async (n: number) => {
    page.querySelectorAll('button')[n].click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { page, press, removed };
}

describe('the devices of an account', () => {
  it('are only read by their owner', () => {
    expect(list(null).page.querySelectorAll('button')).toHaveLength(0);
  });

  it('are removed after a second press', async () => {
    const asked: string[] = [];
    const { press, removed } = list((id) => Promise.resolve(void asked.push(id)));
    await press(0);
    expect(asked).toEqual([]);
    await press(0);
    expect(asked).toEqual(['old']);
    expect(removed).toEqual(['old']);
  });

  it('stay when removing fails, unless the device was gone already', async () => {
    let code = 'NETWORK';
    const { page, press, removed } = list(() => Promise.reject(new ApiError(code, 0)));
    await press(0);
    await press(0);
    expect(removed).toEqual([]);
    expect(page.querySelector('[role=alert]')?.textContent).toContain('NETWORK');
    code = 'DEVICE_NOT_FOUND';
    await press(0);
    expect(removed).toEqual(['old']);
  });
});
