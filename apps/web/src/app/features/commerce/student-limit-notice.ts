import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import type { UsageItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';

/**
 * Warns the team before the plan's students run out (M2.2b): past the limit, codes of new students
 * are refused, so the teacher should hear before a student does. Nothing shows below 80%.
 */
@Component({
  selector: 'app-student-limit-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert],
  host: { class: 'block', '[class.hidden]': '!warns()' },
  template: `
    @if (usage(); as u) {
      @if (warns()) {
        <app-alert [tone]="u.level === 'AT_LIMIT' ? 'error' : 'info'">
          <span class="num">{{
            'redeem.limit.' + u.level | transloco: { used: u.used, limit: u.limit }
          }}</span>
        </app-alert>
      }
    }
  `,
})
export class StudentLimitNotice implements OnInit {
  private readonly http = inject(HttpClient);
  /** The page asking: each answers to its own permission. */
  readonly from = input.required<'access' | 'code-batches'>();
  protected readonly usage = signal<UsageItem | null>(null);

  /** With no plan at all (limit 0) the plan's own notice says it. */
  protected warns(): boolean {
    const u = this.usage();
    return !!u && u.limit > 0 && u.level !== 'OK';
  }

  ngOnInit(): void {
    const url = `${API}/workspace/${this.from()}/usage`;
    // Only a warning: the page works without it.
    firstValueFrom(this.http.get<{ data: UsageItem }>(url)).then(
      (answer) => this.usage.set(answer.data),
      () => undefined,
    );
  }
}
