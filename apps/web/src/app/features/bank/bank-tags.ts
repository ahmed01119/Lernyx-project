import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { QuestionDraft } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Taxonomy } from '../../core/taxonomy/taxonomy';

/** A bank question's kind, points, place and difficulty, in one line. */
@Component({
  selector: 'app-bank-tags',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe],
  host: { class: 'flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-tag text-muted' },
  template: `
    <span class="rounded-full bg-row px-2.5 py-0.5">{{
      'exams.kinds.' + question().kind | transloco
    }}</span>
    @if (question().difficulty; as d) {
      <span class="rounded-full bg-row px-2.5 py-0.5">{{ 'bank.levels.' + d | transloco }}</span>
    }
    @if (question().fromAi) {
      <span class="rounded-full bg-row px-2.5 py-0.5">{{ 'bank.fromAi' | transloco }}</span>
    }
    <span class="num">{{ question().points | lxCount: 'exams.pointCount' }}</span>
    <span>
      {{ taxonomy.gradeName(question().gradeLevelId) }} ·
      {{ taxonomy.subjectName(question().subjectId) }}
      @if (question().topic; as t) {
        · <bdi>{{ t }}</bdi>
      }
    </span>
  `,
})
export class BankTags {
  protected readonly taxonomy = inject(Taxonomy);
  readonly question = input.required<QuestionDraft & { fromAi?: boolean }>();
}
