import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { KEPT_FOR, POLICY_VERSION } from '@edu/shared';
import { OPERATOR, operatorFrom } from '../../core/operator';
import { LegalSheet } from './legal-sheet';
import { LEGAL_TEXTS } from './legal.texts';

describe('the terms and the privacy policy', () => {
  it('are published only with a name, an address and an email', () => {
    const all = { operatorName: 'n', operatorAddress: 'a', supportEmail: 'e@example.com' };
    expect(operatorFrom(all)).toEqual({ name: 'n', address: 'a', email: 'e@example.com' });
    for (const key of Object.keys(all)) expect(operatorFrom({ ...all, [key]: '' })).toBeNull();
  });

  it('say the same in both languages, section by section', () => {
    for (const { ar, en } of Object.values(LEGAL_TEXTS)) {
      const shape = (t: typeof ar) => t.sections.map((s) => [s.body.length, !!s.list]);
      expect(shape(ar)).toEqual(shape(en));
    }
  });

  it('give the times things are really kept for', () => {
    for (const text of Object.values(LEGAL_TEXTS.privacy)) {
      const all = JSON.stringify(text);
      for (const time of Object.values(KEPT_FOR)) expect(all).toContain(`${time} `);
    }
  });

  it('open over the page with who to write to, and close with Escape', async () => {
    // jsdom cannot open a dialog.
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: () => undefined });
    await TestBed.configureTestingModule({
      imports: [
        LegalSheet,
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
        {
          provide: OPERATOR,
          useValue: { name: 'Operator name', address: 'Some street', email: 'help@example.com' },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(LegalSheet);
    fixture.componentRef.setInput('document', 'privacy');
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    for (const text of ['Operator name', 'Some street', 'help@example.com', POLICY_VERSION]) {
      expect(page.textContent).toContain(text);
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closed).toBe(1);
  });
});
