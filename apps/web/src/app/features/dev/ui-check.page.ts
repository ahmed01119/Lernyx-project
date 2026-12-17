import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LanguageService } from '../../core/i18n/language.service';
import { ThemeService } from '../../core/theme/theme.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { OtpInput } from '../../shared/ui/otp-input';
import { PasswordField } from '../../shared/ui/password-field';
import { Segmented } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';

/**
 * Internal page (development builds only, /dev/ui): every shared control in the current direction
 * and theme, to check RTL and dark mode by eye. Sample text is fixed on purpose; it is not product copy.
 */
@Component({
  selector: 'app-ui-check-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    Alert,
    Button,
    OtpInput,
    PasswordField,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex max-w-[1100px] flex-col gap-5 p-6">
      <div class="flex flex-wrap items-center gap-3">
        <h1 class="m-0 text-title font-semibold">UI check</h1>
        <button appButton variant="outline" size="sm" (click)="language.toggle()">AR / EN</button>
        <button appButton variant="outline" size="sm" (click)="theme.toggle($event)">
          Light / dark
        </button>
        <span class="text-caption text-muted">dir = {{ language.dir() }}</span>
      </div>

      <div class="grid gap-5 md:grid-cols-2">
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">Inputs</h2>
          <input class="lx-input" placeholder="الاسم الكامل / Full name" [(ngModel)]="text" />
          <input class="lx-input" aria-invalid="true" value="قيمة غير صحيحة" />
          <app-password-field inputId="pw" [(ngModel)]="pass" [meter]="true" />
          <app-otp-input [(ngModel)]="otp" label="code" />
          <div class="flex items-center gap-2.5">
            <input id="c1" type="checkbox" class="lx-checkbox" [(ngModel)]="checked" />
            <label for="c1">أوافق على الشروط</label>
          </div>
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">Buttons and choice</h2>
          <app-segmented [options]="segments" [(value)]="segment" label="segmented" />
          <div class="flex flex-wrap gap-2">
            <button appButton variant="accent">إجراء أساسي</button>
            <button appButton>افتراضي</button>
            <button appButton variant="outline">محدد</button>
            <button appButton variant="ghost">نص</button>
            <button appButton variant="accent" [loading]="true">تحميل</button>
            <button appButton variant="ink" [done]="true">تم</button>
          </div>
          <app-alert>البيانات غير صحيحة.</app-alert>
          <app-alert tone="success">تم تغيير كلمة المرور.</app-alert>
          <app-alert tone="info">سيظهر هنا ما عليك اليوم.</app-alert>
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">Loading</h2>
          <app-skeleton-rows [rows]="2" />
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">Empty and error</h2>
          <app-empty-state title="لا توجد بيانات بعد" body="ستظهر العناصر هنا بعد إضافتها." />
          <app-error-state />
        </section>
      </div>
    </div>
  `,
})
export class UiCheckPage {
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  protected text = 'عبد الرحمن محمد';
  protected pass = '';
  protected otp = '';
  protected checked = true;
  protected readonly segment = signal('a');
  protected readonly segments = [
    { value: 'a', label: 'اليوم' },
    { value: 'b', label: 'الأسبوع' },
    { value: 'c', label: 'الشهر' },
  ];
}
