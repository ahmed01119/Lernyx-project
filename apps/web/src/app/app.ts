import { Dir } from '@angular/cdk/bidi';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LanguageService } from './core/i18n/language.service';

/**
 * Root. The `dir` wrapper keeps CDK and @angular/aria in step with the language switch (arrow keys,
 * overlays), since they do not watch the <html dir> attribute.
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Dir],
  template: '<div [dir]="language.dir()" class="contents"><router-outlet /></div>',
})
export class App {
  protected readonly language = inject(LanguageService);
}
