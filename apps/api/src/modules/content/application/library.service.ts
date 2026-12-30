import { Inject, Injectable } from '@nestjs/common';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { courseState, isLessonReleased, type LibraryItem } from '@edu/shared';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AccessLookup, type StudentHolding } from '../../commerce/application/access-lookup.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { ReviewLookup } from '../../reviews/application/review-lookup.js';
import { BookRepository } from '../infrastructure/book.repository.js';
import { editionFor } from '../domain/book-editions.js';
import type { BookEditionRow, BookRow } from '../infrastructure/book.schema.js';
import type { CourseRow, LessonRow } from '../infrastructure/content.schema.js';
import { LearningRepository } from '../infrastructure/learning.repository.js';
import type { LessonProgressRow } from '../infrastructure/learning.schema.js';

/** Grants read at most: far above what one student collects. */
const GRANTS_MAX = 300;

/**
 * "My courses and books" (M2.4a): everything a student holds with any teacher, however it was
 * given (by hand, a code, a receipt), and what has ended. What the teacher took back is left out.
 */
@Injectable()
export class LibraryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly holdings: AccessLookup,
    private readonly learning: LearningRepository,
    private readonly books: BookRepository,
    private readonly reviews: ReviewLookup,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  /** What was opened last comes first, then what was given last; ended ones after the rest. */
  async mine(): Promise<LibraryItem[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        // On a teacher's own platform, only that teacher's (M2.5b).
        const held = (await this.holdings.everythingOf(tx, userId, GRANTS_MAX)).filter((h) =>
          shownOnPlatform(h.workspaceId),
        );
        const items = new Map<string, { item: LibraryItem; watchedAt: number }>();
        for (const workspaceId of new Set(held.map((h) => h.workspaceId))) {
          const teacher = await this.learning.workspaceById(tx, workspaceId);
          if (!teacher) continue;
          // Titles, lessons and progress belong to the teacher's workspace: read in its scope.
          await setWorkspaceScope(tx, workspaceId);
          const own = held.filter((h) => h.workspaceId === workspaceId);
          await this.fromTeacher(tx, userId, teacher, own, items);
        }
        return held
          .map((h) => items.get(h.target.id))
          .filter((found) => !!found)
          .sort(
            (a, b) =>
              Number(a.item.state === 'ENDED') - Number(b.item.state === 'ENDED') ||
              b.watchedAt - a.watchedAt,
          )
          .map(({ item }) => item);
      },
      { userId },
    );
  }

  private async fromTeacher(
    tx: Tx,
    userId: string,
    workspace: { slug: string; name: string; status: string },
    held: StudentHolding[],
    items: Map<string, { item: LibraryItem; watchedAt: number }>,
  ): Promise<void> {
    const ids = (kind: 'COURSE' | 'BOOK') =>
      held.filter((h) => h.target.kind === kind).map((h) => h.target.id);
    const holding = new Map(held.map((h) => [h.target.id, h]));
    const active = workspace.status === 'ACTIVE';
    const teacher = { slug: workspace.slug, name: workspace.name };

    const courses = await this.learning.coursesWithLessons(tx, ids('COURSE'));
    const progress = new Map(
      (
        await this.learning.lessonProgress(
          tx,
          userId,
          courses.flatMap((c) => c.lessons.map((l) => l.id)),
        )
      ).map((p) => [p.lessonId, p]),
    );
    const stars = await this.reviews.ownStars(tx, userId, ids('COURSE'));
    for (const { course, lessons } of courses) {
      const made = this.course(course, lessons, progress, holding.get(course.id)!, teacher, active);
      made.item.stars = stars.get(course.id) ?? null;
      items.set(course.id, made);
    }
    const stopped = new Map(
      (await this.books.positions(tx, userId, ids('BOOK'))).map((p) => [p.bookId, p]),
    );
    const editions = await this.books.editions(tx, ids('BOOK'));
    for (const book of await this.learning.booksByIds(tx, ids('BOOK'))) {
      const at = stopped.get(book.id);
      items.set(book.id, {
        item: this.book(
          book,
          holding.get(book.id)!,
          teacher,
          active,
          at?.page,
          editions.filter((e) => e.bookId === book.id),
        ),
        watchedAt: at?.updatedAt.getTime() ?? 0,
      });
    }
  }

  private course(
    course: CourseRow,
    lessons: LessonRow[],
    progress: Map<string, LessonProgressRow>,
    { endsOn, current }: StudentHolding,
    teacher: LibraryItem['teacher'],
    active: boolean,
  ) {
    const shown = courseState(course);
    const open = lessons.filter((l) => isLessonReleased(course, l));
    const done = (l: LessonRow) => !!progress.get(l.id)?.completedAt;
    const at = (l: LessonRow) => progress.get(l.id)?.updatedAt.getTime() ?? 0;
    const last = Math.max(0, open.map(at).indexOf(Math.max(0, ...open.map(at))));
    // Where they stopped, or the next one not done, or any one not done; all done: from the start.
    const next = open.slice(last).find((l) => !done(l)) ?? open.find((l) => !done(l)) ?? open.at(0);
    const live = active && shown === 'PUBLISHED';
    const state = !current
      ? 'ENDED'
      : active && shown === 'SCHEDULED'
        ? 'SOON'
        : active && (live || shown === 'ARCHIVED')
          ? 'OPEN'
          : 'UNAVAILABLE';
    const item: LibraryItem = {
      kind: 'COURSE',
      id: course.id,
      title: course.title,
      coverUrl: null,
      teacher,
      state,
      endsOn,
      opensAt: state === 'SOON' ? (course.publishAt?.toISOString() ?? null) : null,
      onPage: live,
      progress: { done: open.filter(done).length, total: open.length },
      reading: null,
      edition: null,
      next:
        state === 'OPEN' && next
          ? {
              id: next.id,
              title: next.title,
              percent: done(next) ? 100 : (progress.get(next.id)?.percent ?? 0),
            }
          : null,
      stars: null,
    };
    return { item, watchedAt: Math.max(0, ...open.map(at)) };
  }

  private book(
    book: BookRow,
    { endsOn, current, edition }: StudentHolding,
    teacher: LibraryItem['teacher'],
    active: boolean,
    page: number | undefined,
    editions: BookEditionRow[],
  ): LibraryItem {
    const number = editionFor(edition, editions);
    const own = editions.find((e) => e.number === number);
    const pages = number < book.edition ? own?.pageCount : book.pageCount;
    return {
      kind: 'BOOK',
      id: book.id,
      title: book.title,
      coverUrl: book.coverRef ? this.photos.url(book.coverRef) : null,
      teacher,
      state: !current ? 'ENDED' : active && book.status !== 'DRAFT' ? 'OPEN' : 'UNAVAILABLE',
      endsOn,
      opensAt: null,
      onPage: active && book.status === 'PUBLISHED',
      progress: null,
      reading: page && pages ? { page: Math.min(page, pages), pages } : null,
      edition: own ? { number, label: own.label, newer: number < book.edition } : null,
      next: null,
      stars: null,
    };
  }
}
