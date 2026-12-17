import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { EmptyState } from '../../shared/ui/states';

@Component({
  selector: 'app-not-found-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, EmptyState],
  template: `
    <div class="flex min-h-screen items-center justify-center p-6">
      <div class="w-full max-w-[440px] rounded-card bg-card shadow-card">
        <app-empty-state
          icon="alert"
          [title]="'state.notFoundTitle' | transloco"
          [body]="'state.notFoundBody' | transloco"
        >
          <a routerLink="/" class="text-caption font-medium text-fg">{{
            'state.goHome' | transloco
          }}</a>
        </app-empty-state>
      </div>
    </div>
  `,
})
export class NotFoundPage {}
