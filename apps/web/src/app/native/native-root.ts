import { Dir } from '@angular/cdk/bidi';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../core/i18n/language.service';
import { Logo } from '../layout/top-tools';
import { Button } from '../shared/ui/button';
import { EmptyState } from '../shared/ui/states';
import { AppGate } from './app-gate';
import { PhoneFrame } from './phone-frame';
import { PhoneNotifications } from './phone-notifications';
import { ScreenGuard } from './screen-guard';

/** Root of the phone app: the pages, or why they cannot open now. */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Dir, TranslocoPipe, Logo, Button, EmptyState],
  template: `
    <div [dir]="language.dir()" class="contents">
      @if (gate.state() === 'open') {
        <router-outlet />
      } @else {
        <main class="flex min-h-dvh flex-col items-center justify-center gap-6 p-6">
          <app-logo [height]="28" />
          <div class="w-full max-w-[440px] rounded-card bg-card shadow-card">
            @if (gate.state() === 'update') {
              <app-empty-state
                icon="download"
                [title]="'app.updateTitle' | transloco"
                [body]="'app.updateBody' | transloco"
              />
            } @else {
              <app-empty-state
                icon="alert"
                [title]="'app.offlineTitle' | transloco"
                [body]="'app.offlineBody' | transloco"
              >
                <button
                  appButton
                  type="button"
                  variant="accent"
                  class="mt-2"
                  [loading]="trying()"
                  (click)="again()"
                >
                  {{ 'common.retry' | transloco }}
                </button>
              </app-empty-state>
            }
          </div>
        </main>
      }
    </div>
  `,
})
export class NativeRoot {
  protected readonly language = inject(LanguageService);
  protected readonly gate = inject(AppGate);
  private readonly router = inject(Router);
  protected readonly trying = signal(false);

  constructor() {
    inject(PhoneFrame);
    inject(PhoneNotifications);
    inject(ScreenGuard);
  }

  protected async again(): Promise<void> {
    this.trying.set(true);
    await this.gate.enter();
    this.trying.set(false);
    // The pages were guarded while nobody knew who is signed in.
    if (this.gate.state() === 'open') await this.router.navigateByUrl('/');
  }
}
