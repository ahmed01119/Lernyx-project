import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ComplaintSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { HelpStatusTag } from '../help/help-thread';
import type { ComplaintSide } from './complaints.api';

/** One complaint in a list (M6.4), opening beside the list's address. */
@Component({
  selector: 'app-complaint-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, HelpStatusTag],
  host: { class: 'block' },
  template: `
    @let c = complaint();
    <a
      [routerLink]="link()"
      class="flex flex-col gap-0.5 rounded-row p-3 text-fg no-underline hover:bg-row"
    >
      <span class="flex flex-wrap items-center gap-2">
        <bdi class="text-caption font-semibold">{{ c.sender ?? c.workspace.name }}</bdi>
        <app-help-status
          [status]="c.status"
          [side]="side() === 'sender' ? 'student' : 'team'"
          words="complaints.status"
        />
        @if (c.escalated) {
          <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-semibold text-muted">{{
            'complaints.withPlatform' | transloco
          }}</span>
        }
      </span>
      <span class="truncate text-caption"
        ><bdi>{{ c.preview }}</bdi></span
      >
      <span class="text-tag text-muted">
        @if (side() === 'platform') {
          <bdi>{{ c.workspace.name }}</bdi> ·
        }
        {{ 'complaints.topic.' + c.topic | transloco }} ·
        @if (c.child; as child) {
          {{ 'complaints.about' | transloco }} <bdi>{{ child }}</bdi> ·
        }
        <time class="num" [attr.datetime]="c.lastAt">{{ c.lastAt | lxDate }}</time>
      </span>
    </a>
  `,
})
export class ComplaintRow {
  readonly complaint = input.required<ComplaintSummary>();
  readonly side = input.required<ComplaintSide>();
  readonly link = input.required<string[]>();
}
