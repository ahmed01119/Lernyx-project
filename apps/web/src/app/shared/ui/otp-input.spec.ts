import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { OtpInput } from './otp-input';

@Component({
  imports: [ReactiveFormsModule, OtpInput],
  template: `<form [formGroup]="form"><app-otp-input formControlName="code" /></form>`,
})
class Host {
  readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required.bind(Validators)]],
  });
  readonly full: { code?: string; valid: boolean }[] = [];
  constructor() {
    this.form.valueChanges.subscribe(({ code }) => {
      if (code?.length === 6) this.full.push({ code, valid: this.form.valid });
    });
  }
}

async function host() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const boxes = [...(fixture.nativeElement as HTMLElement).querySelectorAll('input')];
  const type = async (box: number, text: string) => {
    boxes[box].value = text;
    boxes[box].dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  return { fixture, boxes, type, shown: () => boxes.map((b) => b.value).join('') };
}

describe('OtpInput', () => {
  it('takes the whole code when a phone keyboard types it into one box', async () => {
    const h = await host();
    await h.type(0, '٣36334');
    expect(h.shown()).toBe('336334');
    // Complete and valid at once, or the page that submits on the last digit would turn it away.
    expect(h.fixture.componentInstance.full).toEqual([{ code: '336334', valid: true }]);
  });

  it('keeps the newest digit of a box typed in again', async () => {
    const h = await host();
    await h.type(0, '1');
    await h.type(0, '12');
    await h.type(1, '7');
    expect(h.shown()).toBe('27');
  });
});
