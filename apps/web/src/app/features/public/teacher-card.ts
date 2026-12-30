import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DirectoryEntry, LocalizedName } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Icon } from '../../shared/ui/icon';
import { Stars } from '../../shared/ui/stars';
import { nameIn } from './public-text';

/** A teacher or a center in a list (D102, M9.3); opens their page. */
@Component({
  selector: 'app-teacher-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxCountPipe, Icon, Stars],
  host: { class: 'flex w-full min-w-0' },
  template: `
    @let t = teacher();
    <a
      [routerLink]="link()"
      class="flex h-full w-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card ring-1 ring-transparent transition hover:ring-line"
      data-directory-card
      [attr.data-kind]="t.kind"
    >
      <div class="flex items-center gap-3">
        <span
          class="flex size-14 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-heading font-semibold text-muted ring-1 ring-line"
          aria-hidden="true"
        >
          @if (t.photoUrl) {
            <img [src]="t.photoUrl" alt="" class="size-full object-cover" />
          } @else {
            {{ t.name.trim().charAt(0) }}
          }
        </span>
        <div class="flex min-w-0 flex-col gap-1">
          <strong class="truncate text-body font-semibold"
            ><bdi>{{ t.name }}</bdi></strong
          >
          <div class="flex flex-wrap gap-1.5">
            @if (t.kind === 'CENTER') {
              <span
                class="inline-flex items-center gap-1 rounded-full bg-row px-2 py-0.5 text-tag font-medium"
                data-center-tag
                ><app-icon name="building" [size]="12" />{{ 'directory.center' | transloco }}</span
              >
            }
            @if (t.mine) {
              <span
                class="rounded-full bg-ink px-2 py-0.5 text-tag font-medium text-on-ink"
                data-mine-tag
                >{{ 'directory.mine' | transloco }}</span
              >
            }
          </div>
        </div>
      </div>
      @if (t.headline) {
        <p class="m-0 line-clamp-2 text-caption text-muted">
          <bdi>{{ t.headline }}</bdi>
        </p>
      }
      @if (t.subjects.length || t.grades.length) {
        <p class="m-0 line-clamp-2 text-caption">
          {{ names(t.subjects) }}
          @if (t.subjects.length && t.grades.length) {
            <span class="text-muted"> · </span>
          }
          <span class="text-muted">{{ names(t.grades) }}</span>
        </p>
      }
      <div class="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-tag text-muted">
        @if (t.kind === 'CENTER' && t.teacherCount) {
          <span class="num">{{ t.teacherCount | lxCount: 'centerPage.teacherCount' }}</span>
        }
        @if (t.groupCount) {
          <span class="num">{{ t.groupCount | lxCount: 'centerPage.groupCount' }}</span>
        }
        @if (t.courseCount) {
          <span class="num">{{ t.courseCount | lxCount: 'publicPages.courseCount' }}</span>
        }
        @if (t.bookCount) {
          <span class="num">{{ t.bookCount | lxCount: 'publicPages.bookCount' }}</span>
        }
        @if (t.rating; as r) {
          <span class="inline-flex items-center gap-1 text-fg" data-directory-rating>
            <app-stars [value]="r.average" [size]="12" />
            <strong class="num font-semibold">{{ r.average }}</strong>
            <span class="num text-muted">({{ r.count }})</span>
          </span>
        }
      </div>
    </a>
  `,
})
export class TeacherCard {
  private readonly language = inject(LanguageService);
  readonly teacher = input.required<
    Omit<DirectoryEntry, 'mine' | 'teacherId'> & Partial<Pick<DirectoryEntry, 'mine' | 'teacherId'>>
  >();

  protected readonly link = computed(() => {
    const t = this.teacher();
    if (t.teacherId) return ['/c', t.slug, 'teachers', t.teacherId];
    return [t.kind === 'CENTER' ? '/c' : '/t', t.slug];
  });

  protected names(list: LocalizedName[]): string {
    return list.map((n) => nameIn(n, this.language.lang())).join('، ');
  }
}
