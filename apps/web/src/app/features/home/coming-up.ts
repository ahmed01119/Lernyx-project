import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ComingUpItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { itemSegment } from '../learn/item-path';
import { Icon, type IconName } from '../../shared/ui/icon';

const DAY_MS = 86_400_000;

/**
 * The student's "coming up" card (M4.5b-2): exams closing or opening, assignments due, live
 * classes, extra attempts given and access ending in the next 14 days, across teachers, soonest first. Each row
 * opens where the student acts; what is due within a day reads in the accent.
 */
@Component({
  selector: 'app-coming-up',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col gap-0.5">
      <h2 class="m-0 text-heading font-semibold">{{ 'home.comingUp.title' | transloco }}</h2>
      <span class="text-caption text-muted">{{ 'home.comingUp.subtitle' | transloco }}</span>
    </div>
    <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
      @for (c of items(); track c.kind + (c.item?.id ?? c.target.id)) {
        <li>
          <a
            [routerLink]="link(c)"
            class="flex h-full items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
          >
            <span class="flex size-9 flex-none items-center justify-center rounded-full bg-card">
              <app-icon [name]="icon(c)" [size]="16" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate font-medium"
                ><bdi>{{ c.item?.title ?? c.target.title }}</bdi></span
              >
              <span class="truncate text-caption text-muted"
                ><bdi>{{ c.teacher.name }}</bdi>
                @if (c.item) {
                  · <bdi>{{ c.target.title }}</bdi>
                }
              </span>
              <span
                class="text-caption font-medium"
                [class.text-accent-text]="urgent(c)"
                [attr.title]="c.at ? exact(c.at) : null"
              >
                @switch (c.kind) {
                  @case ('EXTRA_ATTEMPT') {
                    {{ 'home.comingUp.EXTRA_ATTEMPT' | transloco: { n: (c.attempts | lxNumber) } }}
                    @if (c.at) {
                      · {{ 'home.comingUp.until' | transloco: { when: soon(c.at) } }}
                    }
                  }
                  @case ('ACCESS_ENDS') {
                    {{ 'home.comingUp.ACCESS_ENDS' | transloco: { date: day(c.endsOn!) } }}
                  }
                  @default {
                    {{ 'home.comingUp.' + c.kind | transloco: { when: soon(c.at!) } }}
                  }
                }
              </span>
            </span>
          </a>
        </li>
      }
    </ul>
  `,
})
export class ComingUp {
  private readonly language = inject(LanguageService);
  readonly items = input.required<ComingUpItem[]>();

  protected link(c: ComingUpItem): unknown[] {
    const base = ['/t', c.teacher.slug];
    if (!c.item) {
      return [...base, { COURSE: 'c', BOOK: 'b', GROUP: 'g' }[c.target.kind], c.target.id];
    }
    return [...base, 'c', c.target.id, itemSegment(c.item.kind), c.item.id];
  }

  protected icon(c: ComingUpItem): IconName {
    if (c.kind === 'ACCESS_ENDS') return 'calendar';
    if (c.kind === 'LIVE_NOW' || c.kind === 'LIVE_STARTS') return 'live';
    return c.item?.kind === 'ASSIGNMENT' ? 'homework' : 'exam';
  }

  /** Closing or due within a day, or access ending today or tomorrow. */
  protected urgent(c: ComingUpItem): boolean {
    if (c.kind === 'EXAM_OPENS') return false;
    if (c.at) return Date.parse(c.at) - Date.now() <= DAY_MS;
    return !!c.endsOn && Date.parse(`${c.endsOn}T23:59:59+02:00`) - Date.now() <= 2 * DAY_MS;
  }

  protected soon(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }

  protected exact(at: string): string {
    return this.language.formatDate(at, { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected day(on: string): string {
    return this.language.formatDate(`${on}T12:00:00Z`, { dateStyle: 'medium' });
  }
}
