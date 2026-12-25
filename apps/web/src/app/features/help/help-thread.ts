import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { HelpAbout, HelpRequestDetail, HelpStatus } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';

/** What a request is about: the lesson or exam, and the question with both answers. */
@Component({
  selector: 'app-help-about',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'flex flex-col gap-3 rounded-row bg-row p-4' },
  template: `
    @let a = about();
    <div class="flex items-start gap-3">
      <span
        class="flex size-9 flex-none items-center justify-center rounded-full bg-card text-muted"
      >
        <app-icon [name]="a.kind === 'LESSON' ? 'film' : 'exam'" [size]="16" />
      </span>
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="text-tag text-muted"
          >{{ 'help.about.' + a.kind | transloco }} · <bdi>{{ a.courseTitle }}</bdi></span
        >
        <span class="text-caption font-semibold break-words"
          ><bdi>{{ a.title }}</bdi></span
        >
      </div>
    </div>
    @if (a.question; as q) {
      <div class="flex flex-col gap-2 border-t border-line pt-3">
        <span class="text-tag font-semibold text-muted">
          {{ 'exams.questionN' | transloco: { n: (q.number | lxNumber) } }}
          @if (q.earned !== null) {
            · <span class="num">{{ q.earned | lxNumber }} / {{ q.points | lxNumber }}</span>
          }
        </span>
        <p class="m-0 text-caption whitespace-pre-line">
          <bdi>{{ q.body }}</bdi>
        </p>
        <dl class="m-0 grid gap-1.5 text-caption sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt class="text-muted">{{ 'help.mine' | transloco }}</dt>
          <dd class="m-0 whitespace-pre-line">
            <bdi>{{ words(a, q.mine) ?? ('exams.take.noAnswer' | transloco) }}</bdi>
          </dd>
          @if (q.right !== null) {
            <dt class="text-muted">{{ 'help.right' | transloco }}</dt>
            <dd class="m-0 font-medium text-positive">
              <bdi>{{ words(a, q.right) }}</bdi>
            </dd>
          }
        </dl>
      </div>
    }
  `,
})
export class HelpAboutCard {
  readonly about = input.required<HelpAbout>();
  private readonly transloco = inject(TranslocoService);

  /** True or false questions keep `true` / `false`: put them in words. */
  protected words(a: HelpAbout, value: string | null): string | null {
    if (value === null) return null;
    if (a.question?.kind !== 'TRUE_FALSE') return value;
    return this.transloco.translate(value === 'true' ? 'exams.true' : 'exams.false');
  }
}

/**
 * The messages of a request, oldest first: the student's on one side, the team's on the other,
 * with their pictures (loaded on demand through short-lived addresses).
 */
@Component({
  selector: 'app-help-thread',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Icon],
  host: { class: 'flex flex-col gap-3' },
  template: `
    @for (m of request().thread; track m.id) {
      <article
        class="flex max-w-[85%] flex-col gap-1.5 rounded-row p-3"
        [class]="mine(m.fromTeam) ? 'self-end bg-ink text-on-ink' : 'self-start bg-row'"
      >
        <header class="flex flex-wrap items-center gap-x-2 text-tag opacity-80">
          <bdi class="font-semibold">{{ m.author }}</bdi>
          @if (m.fromTeam) {
            <span>· {{ 'help.team' | transloco }}</span>
          }
          <time class="num" [attr.datetime]="m.at">{{
            m.at | lxDate: { dateStyle: 'medium', timeStyle: 'short' }
          }}</time>
        </header>
        <p class="m-0 text-caption break-words whitespace-pre-line">
          <bdi>{{ m.body }}</bdi>
        </p>
        @if (m.hasPicture) {
          @if (urls()[m.id]; as src) {
            <a [href]="src" target="_blank" rel="noopener" class="block">
              <img
                [src]="src"
                [alt]="'help.picture' | transloco"
                class="max-h-72 w-auto max-w-full rounded-[10px] object-contain"
              />
            </a>
          } @else {
            <span class="flex items-center gap-1.5 text-tag opacity-80">
              <app-icon name="image" [size]="14" />{{ 'help.pictureLoading' | transloco }}
            </span>
          }
        }
      </article>
    }
  `,
})
export class HelpThread {
  readonly request = input.required<HelpRequestDetail>();
  /** Whose messages sit on the reading side. */
  readonly side = input.required<'student' | 'team'>();
  readonly pictureUrl = input.required<(id: string, messageId: string) => Promise<string>>();
  protected readonly urls = signal<Record<string, string>>({});

  constructor() {
    effect(() => {
      const request = this.request();
      untracked(() => {
        for (const m of request.thread) {
          if (!m.hasPicture || this.urls()[m.id]) continue;
          void this.pictureUrl()(request.id, m.id)
            .then((url) => this.urls.update((all) => ({ ...all, [m.id]: url })))
            .catch(() => undefined);
        }
      });
    });
  }

  protected mine(fromTeam: boolean): boolean {
    return fromTeam === (this.side() === 'team');
  }
}

/** A request's status as a small tag; the colour says whose turn it is. */
@Component({
  selector: 'app-help-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'inline-flex' },
  template: `<span
    class="rounded-full px-2.5 py-0.5 text-tag font-semibold whitespace-nowrap"
    [class]="tone()"
    >{{ 'help.status.' + side() + '.' + status() | transloco }}</span
  >`,
})
export class HelpStatusTag {
  readonly status = input.required<HelpStatus>();
  readonly side = input.required<'student' | 'team'>();

  /** The side that has to act sees it in the accent colour. */
  protected tone(): string {
    if (this.status() === 'CLOSED') return 'bg-row text-muted';
    const waitsForMe = (this.status() === 'NEW') === (this.side() === 'team');
    return waitsForMe ? 'bg-accent-soft text-accent-text' : 'bg-positive-soft text-positive';
  }
}
