import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { NATIVE_APP } from '../../core/native/native-app';
import { PhotoButton } from './photo-button';

function button(native: { platform: string; cameraAllowed?: () => Promise<boolean> } | null) {
  TestBed.configureTestingModule({
    imports: [
      PhotoButton,
      TranslocoTestingModule.forRoot({
        langs: { ar: { app: { takePhoto: 'صوّر' } } },
        translocoConfig: { availableLangs: ['ar'], defaultLang: 'ar' },
      }),
    ],
    providers: [{ provide: NATIVE_APP, useValue: native }],
  });
  const fixture = TestBed.createComponent(PhotoButton);
  fixture.detectChanges();
  const refused: string[] = [];
  fixture.componentInstance.refused.subscribe((key) => refused.push(key));
  const field = (fixture.nativeElement as HTMLElement).querySelector('input');
  return { fixture, field, refused };
}

describe('taking a photo', () => {
  it('is offered in the Android app only, where the file field has no camera', () => {
    expect(button(null).field).toBeNull();
    TestBed.resetTestingModule();
    expect(button({ platform: 'IOS' }).field).toBeNull();
    TestBed.resetTestingModule();
    const { field } = button({ platform: 'ANDROID' });
    // Capacitor opens the camera for exactly this pair.
    expect(field?.getAttribute('accept')).toBe('image/*');
    expect(field?.hasAttribute('capture')).toBe(true);
  });

  it('says so when the camera was refused, and nothing when the student went back', async () => {
    let allowed = false;
    const { fixture, field, refused } = button({
      platform: 'ANDROID',
      cameraAllowed: () => Promise.resolve(allowed),
    });
    field!.dispatchEvent(new Event('cancel'));
    await fixture.whenStable();
    expect(refused).toEqual(['app.cameraBlocked']);
    allowed = true;
    field!.dispatchEvent(new Event('cancel'));
    await fixture.whenStable();
    expect(refused).toHaveLength(1);
  });
});
