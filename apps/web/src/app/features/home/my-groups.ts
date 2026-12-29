import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import type { LocalizedName, MyGroup } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Icon } from '../../shared/ui/icon';
import { SlotPipe } from '../centers/schedule-format';
import { LearnApi } from '../learn/learn.api';
import { nameIn } from '../public/public-text';

/**
 * "My groups" on the student home (M5.5a): the center groups the student has a place in, with
 * their weekly times, the next meeting and how to reach the branch. Hidden when there are none or
 * when they cannot load (the rest of the home still works).
 */
@Component({
  selector: 'app-my-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Icon, SlotPipe],
  template: `
    @if (groups().length) {
      <section class="flex flex-col gap-4" data-my-groups>
        <h2 class="m-0 text-heading font-semibold">{{ 'myGroups.title' | transloco }}</h2>
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (g of groups(); track g.enrollmentId) {
            <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-my-group>
              <div class="flex flex-col gap-1">
                <span class="text-caption text-muted"
                  ><bdi>{{ g.center.name }}</bdi></span
                >
                <strong class="text-body font-semibold"
                  ><bdi>{{ g.group.name }}</bdi></strong
                >
                <span class="text-caption"
                  >{{ name(g.subject) }} <span class="text-muted">·</span>
                  <span class="text-muted">{{ name(g.grade) }}</span></span
                >
              </div>
              <div class="flex flex-col gap-1.5 text-caption">
                <span class="flex items-center gap-1.5">
                  <app-icon name="user" [size]="14" class="text-muted" />
                  <bdi>{{ g.teacherName }}</bdi>
                </span>
                @if (g.group.mode !== 'ONLINE') {
                  <span class="flex items-center gap-1.5">
                    <app-icon name="map-pin" [size]="14" class="text-muted" />
                    <bdi>{{ g.branch.name }}</bdi>
                    @if (g.branch.area) {
                      · <bdi>{{ g.branch.area }}</bdi>
                    }
                  </span>
                } @else {
                  <span class="flex items-center gap-1.5">
                    <app-icon name="monitor" [size]="14" class="text-muted" />
                    {{ 'groups.mode.ONLINE' | transloco }}
                  </span>
                }
              </div>
              @if (g.slots.length) {
                <ul class="m-0 flex list-none flex-col gap-1 p-0">
                  @for (s of g.slots; track $index) {
                    <li class="num rounded-row bg-row px-3 py-1.5 text-caption">
                      {{ s | lxSlot }}
                    </li>
                  }
                </ul>
              }
              <div
                class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-caption"
              >
                <span class="num text-muted" data-next-session>
                  @if (g.nextSessionAt) {
                    {{ 'groups.next' | transloco }}: {{ g.nextSessionAt | lxDate: dateTime }}
                  } @else {
                    {{ 'groups.noNext' | transloco }}
                  }
                </span>
                <span class="flex items-center gap-3">
                  @if (g.branch.phone) {
                    <a
                      class="text-fg"
                      [href]="'tel:' + g.branch.phone"
                      [attr.aria-label]="'myGroups.call' | transloco"
                      ><app-icon name="phone" [size]="16"
                    /></a>
                  }
                  @if (g.branch.mapUrl && g.group.mode !== 'ONLINE') {
                    <a
                      class="text-fg"
                      [href]="g.branch.mapUrl"
                      target="_blank"
                      rel="noopener"
                      [attr.aria-label]="'centerPage.map' | transloco"
                      ><app-icon name="map-pin" [size]="16"
                    /></a>
                  }
                </span>
              </div>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class MyGroupsSection implements OnInit {
  private readonly learn = inject(LearnApi);
  private readonly language = inject(LanguageService);

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly groups = signal<MyGroup[]>([]);

  ngOnInit(): void {
    this.learn.groups().then(
      (groups) => this.groups.set(groups),
      () => this.groups.set([]),
    );
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}
