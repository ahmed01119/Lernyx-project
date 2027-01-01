import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ExamDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';

/**
 * The exam as a student sees it (M3.1): instructions, time and marks, then every question without
 * the right answers. Choices can be tried here but nothing is saved; solving is M3.2.
 */
@Component({
  selector: 'app-exam-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxNumberPipe, Icon],
  template: `
    @let e = exam();
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-kpi font-semibold">
          <bdi>{{ e.item.title }}</bdi>
        </h2>
        <div class="num flex flex-wrap gap-2 text-caption">
          <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
            <app-icon name="exam" [size]="14" />{{
              e.questions.length | lxCount: 'exams.questionCount'
            }}
          </span>
          <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
            <app-icon name="star" [size]="14" />{{ e.totalPoints | lxCount: 'exams.pointCount' }}
          </span>
          <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
            <app-icon name="clock" [size]="14" />{{
              e.durationMinutes
                ? (e.durationMinutes | lxCount: 'exams.minuteCount')
                : ('exams.noTimeLimit' | transloco)
            }}
          </span>
          <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
            <app-icon name="rewind" [size]="14" />{{
              e.maxAttempts | lxCount: 'exams.attemptCount'
            }}
          </span>
        </div>
        @if (e.instructions) {
          <p class="m-0 whitespace-pre-line text-body text-muted">
            <bdi>{{ e.instructions }}</bdi>
          </p>
        }
        @if (e.shuffleQuestions || e.shuffleOptions) {
          <p class="m-0 text-caption text-muted">{{ 'exams.preview.shuffled' | transloco }}</p>
        }
      </header>

      @for (q of e.questions; track q.id; let i = $index) {
        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <div class="flex items-start justify-between gap-3">
            <span class="num rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink">
              {{ 'exams.questionN' | transloco: { n: (i + 1 | lxNumber) } }}
            </span>
            <span class="num text-caption text-muted">{{
              q.points | lxCount: 'exams.pointCount'
            }}</span>
          </div>
          <p class="m-0 whitespace-pre-line text-body">
            <bdi>{{ q.body }}</bdi>
          </p>
          @if (q.imageUrl) {
            <img
              [src]="q.imageUrl"
              alt=""
              class="max-h-80 max-w-full self-start rounded-row border border-line bg-white object-contain"
            />
          }
          @switch (q.kind) {
            @case ('ESSAY') {
              <textarea
                class="lx-input"
                rows="4"
                [placeholder]="'exams.preview.essay' | transloco"
                [attr.aria-label]="'exams.preview.essay' | transloco"
              ></textarea>
            }
            @case ('TRUE_FALSE') {
              <div class="flex gap-2">
                @for (value of [true, false]; track value) {
                  <label
                    class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-row border border-line px-4 py-2.5 text-body has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink sm:flex-none"
                  >
                    <input type="radio" class="sr-only" [name]="'p-' + q.id" />
                    {{ (value ? 'exams.true' : 'exams.false') | transloco }}
                  </label>
                }
              </div>
            }
            @default {
              @if (q.kind === 'MULTIPLE') {
                <span class="text-caption text-muted">{{
                  'exams.preview.pickAll' | transloco
                }}</span>
              }
              <div class="flex flex-col gap-2">
                @for (o of q.options; track o.id) {
                  <label
                    class="flex cursor-pointer items-center gap-3 rounded-row border border-line px-4 py-2.5 text-body has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink"
                  >
                    <input
                      [type]="q.kind === 'MULTIPLE' ? 'checkbox' : 'radio'"
                      class="size-4 flex-none accent-current"
                      [name]="'p-' + q.id"
                    />
                    <bdi>{{ o.body }}</bdi>
                  </label>
                }
              </div>
            }
          }
        </section>
      }
    </div>
  `,
})
export class ExamPreview {
  readonly exam = input.required<ExamDetail>();
}
