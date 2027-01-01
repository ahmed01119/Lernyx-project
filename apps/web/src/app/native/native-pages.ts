import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../core/auth/auth.service';
import { NATIVE_APP } from '../core/native/native-app';
import { AccountPage } from '../features/account/account.page';
import { NotificationsApi } from '../features/notifications/notifications.api';
import { Button } from '../shared/ui/button';
import { Icon } from '../shared/ui/icon';
import { EmptyState } from '../shared/ui/states';
import { PhoneNotificationsSection } from './phone-notifications-section';

@Component({
  selector: 'app-sign-out',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button, Icon],
  template: `
    <button appButton type="button" variant="outline" (click)="signOut()">
      <app-icon name="logout" [size]="16" class="rtl:-scale-x-100" />{{
        'common.signOut' | transloco
      }}
    </button>
  `,
})
export class SignOut {
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationsApi);
  private readonly router = inject(Router);

  protected async signOut(): Promise<void> {
    await this.auth.logout();
    this.notifications.reset();
    await this.router.navigate(['/auth/login'], { replaceUrl: true });
  }
}

/** The account page of the website, with signing out and the app's version under it. */
@Component({
  selector: 'app-native-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, AccountPage, PhoneNotificationsSection, SignOut],
  template: `
    <app-account-page><app-phone-notifications /></app-account-page>
    <div class="mt-5 flex items-center justify-between gap-3">
      <app-sign-out />
      <span class="text-caption text-muted"
        >{{ 'app.version' | transloco }} <bdi class="num" dir="ltr">{{ version }}</bdi></span
      >
    </div>
  `,
})
export class NativeAccountPage {
  protected readonly version = inject(NATIVE_APP)?.version;
}

/** A teacher, a center's team or an admin signed in: their work is on the website (D124 rule 1). */
@Component({
  selector: 'app-website-only',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, EmptyState, SignOut],
  template: `
    <main class="flex min-h-dvh items-center justify-center p-6">
      <div class="w-full max-w-[440px] rounded-card bg-card shadow-card">
        <app-empty-state
          icon="monitor"
          [title]="'app.websiteTitle' | transloco"
          [body]="'app.websiteBody' | transloco"
        >
          <app-sign-out class="mt-2" />
        </app-empty-state>
      </div>
    </main>
  `,
})
export class WebsiteOnlyPage {}

/** An address the app does not have. */
@Component({
  selector: 'app-not-in-app',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, EmptyState],
  template: `
    <main class="flex min-h-dvh items-center justify-center p-6">
      <div class="w-full max-w-[440px] rounded-card bg-card shadow-card">
        <app-empty-state
          icon="alert"
          [title]="'app.notHere' | transloco"
          [body]="'app.notHereBody' | transloco"
        >
          <a routerLink="/" class="text-caption font-medium text-fg">{{
            'state.goHome' | transloco
          }}</a>
        </app-empty-state>
      </div>
    </main>
  `,
})
export class NotInAppPage {}
