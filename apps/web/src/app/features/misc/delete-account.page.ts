import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ACCOUNT_CLOSURE_DAYS } from '@edu/shared';
import { SUPPORT_EMAIL } from '../../core/support-email';
import { Button } from '../../shared/ui/button';
import { PageMeta } from '../public/page-meta';
import { PublicFrame } from '../public/public-frame';

/** How to delete an account without the app (M11.2): the address Google Play asks for. */
@Component({
  selector: 'app-delete-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Button, PublicFrame],
  template: `
    <app-public-frame>
      <article class="mx-auto flex max-w-[680px] flex-col gap-5 pt-4">
        <header class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'deleteAccount.title' | transloco }}</h1>
          <p class="m-0 text-muted">{{ 'deleteAccount.intro' | transloco }}</p>
        </header>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'deleteAccount.how' | transloco }}</h2>
          <ol class="m-0 flex list-decimal flex-col gap-1.5 ps-5">
            @for (step of steps; track step) {
              <li>{{ 'deleteAccount.step' + step | transloco }}</li>
            }
          </ol>
          <a appButton variant="ink" size="sm" routerLink="/auth/login" class="self-start">{{
            'deleteAccount.signIn' | transloco
          }}</a>
          <p class="m-0 text-caption text-muted">
            {{ 'deleteAccount.forgot' | transloco }}
            <a routerLink="/auth/forgot" class="font-medium text-fg">{{
              'deleteAccount.forgotLink' | transloco
            }}</a>
          </p>
          @if (email) {
            <p class="m-0 text-caption text-muted">
              {{ 'deleteAccount.write' | transloco }}
              <a [href]="'mailto:' + email" class="font-medium text-fg"
                ><bdi dir="ltr">{{ email }}</bdi></a
              >
            </p>
          }
        </section>

        @for (part of parts; track part) {
          <section class="flex flex-col gap-1.5 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">
              {{ 'deleteAccount.' + part + 'Title' | transloco }}
            </h2>
            <p class="m-0">{{ 'deleteAccount.' + part | transloco: { days } }}</p>
          </section>
        }
      </article>
    </app-public-frame>
  `,
})
export class DeleteAccountPage {
  protected readonly email = inject(SUPPORT_EMAIL);
  protected readonly days = ACCOUNT_CLOSURE_DAYS;
  protected readonly steps = [1, 2, 3];
  protected readonly parts = ['when', 'erased', 'kept', 'owner'];

  constructor() {
    const texts = inject(TranslocoService);
    inject(PageMeta).set({
      title: `${texts.translate('deleteAccount.title')} · Lernova`,
      description: texts.translate('deleteAccount.intro'),
    });
  }
}
