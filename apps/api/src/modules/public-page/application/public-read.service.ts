import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTerms,
  cairoToday,
  isLessonReleased,
  type LocalizedName,
  type PublicBook,
  type PublicBundle,
  type PublicBundleCard,
  type PublicBookCard,
  type PublicCenter,
  type PublicGroup,
  type PublicCourse,
  type PublicCourseCard,
  type CourseRating,
  type PublicReviewPage,
  type PublicPrice,
  type PublicTeacher,
  type PublicTeacherSummary,
  WEEK_ORDER,
} from '@edu/shared';
import { BUNDLES_MAX } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { PublicPageRepository } from '../infrastructure/public-page.repository.js';
import { PublicReadRepository } from '../infrastructure/public-read.repository.js';
import { PublicCenterRepository } from '../infrastructure/public-center.repository.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.port.js';
import { termsOf } from '../../commerce/domain/access-terms.js';
import { offerOf, splitOf } from '../../commerce/domain/installments.js';
import { BundleRepository, separately } from '../../commerce/infrastructure/bundle.repository.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { ReviewLookup } from '../../reviews/application/review-lookup.js';
import { EXAM_ITEMS, type ExamItems } from '../../content/application/exam-items.port.js';
import { PUBLIC_CACHE_SECONDS, PublicPageCache } from './public-page.cache.js';

type LiveCourse = Awaited<ReturnType<PublicReadRepository['liveCourses']>>[number];
type LessonRow = Awaited<ReturnType<PublicReadRepository['lessons']>>[number];
type BookRow = Awaited<ReturnType<PublicReadRepository['liveBooks']>>[number];
type Workspace = { id: string; name: string; slug: string; type: 'TEACHER' | 'CENTER' };

/**
 * The public pages (M1.4b): a teacher's page and each live course, for anyone, without signing in.
 * Only active workspaces and live courses show; inside a course, only lessons that are released.
 * Nothing runs at a scheduled time: answers are cached until the next scheduled change at most.
 */
@Injectable()
export class PublicReadService {
  constructor(
    private readonly database: DatabaseService,
    private readonly read: PublicReadRepository,
    private readonly profiles: PublicPageRepository,
    private readonly cache: PublicPageCache,
    private readonly sales: AccessLookup,
    private readonly reviews: ReviewLookup,
    private readonly centers: PublicCenterRepository,
    private readonly bundles: BundleRepository,
    private readonly accounts: AccountDirectory,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    @Inject(EXAM_ITEMS) private readonly exams: ExamItems,
  ) {}

  /**
   * Leaves out exams and questions assignments that have no questions yet, and live classes with
   * no time yet: students could not take them. Answer-sheet assignments stay.
   */
  private async withQuestions(tx: Tx, items: LessonRow[]): Promise<LessonRow[]> {
    const empty = await this.exams.empty(
      tx,
      items.filter((l) => l.kind !== 'LESSON').map((l) => l.id),
    );
    return items.filter((l) => !empty.has(l.id));
  }

  async teacher(slug: string): Promise<PublicTeacher> {
    return this.cached(slug, 'teacher', (tx, workspace, now) => this.page(tx, workspace, now));
  }

  private async page(tx: Tx, workspace: Workspace, now: Date): Promise<PublicTeacher> {
    const summary = await this.summary(tx, workspace);
    const profile = await this.profiles.profile(tx, workspace.id);
    const live = await this.read.liveCourses(tx, now);
    const lessons = await this.read.lessons(
      tx,
      live.map((c) => c.id),
    );
    const units = await this.read.units(
      tx,
      live.map((c) => c.id),
    );
    const ratings = await this.reviews.publicRatings(tx, workspace.id);
    const cards = live.map((c) =>
      card(
        c,
        units.filter((u) => u.courseId === c.id).length,
        lessons.filter((l) => l.courseId === c.id && released(c, l, now)),
        ratings.get(c.id) ?? null,
      ),
    );
    const books = (await this.read.liveBooks(tx)).map((b) => this.bookCard(b));
    return {
      ...summary,
      bio: profile?.bio ?? null,
      links: {
        facebook: profile?.facebookUrl ?? null,
        youtube: profile?.youtubeUrl ?? null,
        tiktok: profile?.tiktokUrl ?? null,
        telegram: profile?.telegramUrl ?? null,
      },
      subjects: distinct([...cards, ...books].map((c) => c.subject)),
      grades: distinct([...cards, ...books].map((c) => c.grade)),
      courses: cards,
      books,
      bundles: await this.bundleCards(tx, workspace.id),
    };
  }

  /** Bundles that can be bought now (M8.2): on sale, with everything in them published. */
  private async bundleCards(tx: Tx, workspaceId: string): Promise<PublicBundleCard[]> {
    const rows = await this.bundles.list(tx, workspaceId, BUNDLES_MAX);
    const contents = await this.bundles.contents(
      tx,
      rows.map((r) => r.bundle.id),
    );
    return rows.flatMap(({ bundle, product }) => {
      const price = product.onSale ? publicPrice(product) : null;
      const items = contents(bundle.id);
      if (!price || !items.length || !items.every((i) => i.live)) return [];
      return [
        {
          id: bundle.id,
          title: bundle.title,
          description: bundle.description,
          items: items.map(({ kind, id, title }) => ({ kind, id, title })),
          price,
          separatePiasters: separately(items),
        },
      ];
    });
  }

  /** A bundle's page (M8.2), with its courses and books as the teacher's page shows them. */
  async bundle(slug: string, bundleId: string): Promise<PublicBundle> {
    return this.cached(slug, `bundle:${bundleId}`, async (tx, workspace, now) => {
      const { courses, books, bundles } = await this.page(tx, workspace, now);
      const bundle = bundles.find((b) => b.id === bundleId);
      if (!bundle) throw new AppError('BUNDLE_NOT_FOUND', HttpStatus.NOT_FOUND);
      const of = <T extends { id: string }>(cards: T[]) =>
        bundle.items.flatMap((i) => cards.find((c) => c.id === i.id) ?? []);
      return {
        ...bundle,
        courses: of(courses),
        books: of(books),
        teacher: await this.summary(tx, workspace),
        transfer: await this.sales.takesTransfers(tx, workspace.id),
      };
    });
  }

  /**
   * A center's page (M5.4a): its own page data, plus open branches, the teachers it shows, and the
   * listed groups of the current academic year with their weekly times. A group shows only with
   * an open branch, a shown teacher and at least one slot. Not found for a teacher's workspace.
   */
  async center(slug: string): Promise<PublicCenter> {
    return this.cached(slug, 'center', async (tx, workspace, now) => {
      if (workspace.type !== 'CENTER') throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
      const page = await this.page(tx, workspace, now);
      const branches = await this.centers.openBranches(tx);
      const open = new Set(branches.map((b) => b.id));
      const members = await this.centers.shownTeachers(tx);
      const memberOf = new Map(members.map((m) => [m.userId, m.id]));
      const people = await this.accounts.findMany(
        tx,
        members.map((m) => m.userId),
      );
      const names = await this.centers.names(
        tx,
        [...new Set(members.flatMap((m) => m.subjectIds))],
        [...new Set(members.flatMap((m) => m.gradeLevelIds))],
      );
      const teachers = members.map((m) => ({
        id: m.id,
        name: people.get(m.userId)?.fullName ?? '',
        subjects: names.subjects.filter((n) => m.subjectIds.includes(n.id)).map(localized),
        grades: names.grades.filter((n) => m.gradeLevelIds.includes(n.id)).map(localized),
      }));

      const rows = (await this.centers.listedGroups(tx)).filter(
        (g) => open.has(g.branchId) && memberOf.has(g.teacherUserId),
      );
      const slots = await this.centers.slots(
        tx,
        rows.map((g) => g.id),
      );
      const live = new Map(page.courses.map((c) => [c.id, c.title]));
      const groups: PublicGroup[] = rows
        .map((g) => ({
          id: g.id,
          name: g.name,
          teacherId: memberOf.get(g.teacherUserId)!,
          branchId: g.branchId,
          subject: { ar: g.subjectAr, en: g.subjectEn },
          grade: { ar: g.gradeAr, en: g.gradeEn },
          mode: g.mode,
          paymentType: g.paymentType,
          pricePiasters: g.pricePiasters,
          course:
            g.courseId && live.has(g.courseId)
              ? { id: g.courseId, title: live.get(g.courseId)! }
              : null,
          slots: slots
            .filter((s) => s.groupId === g.id)
            .map(({ weekday, startMinute, durationMinutes }) => ({
              weekday,
              startMinute,
              durationMinutes,
            }))
            .sort(
              (a, b) =>
                WEEK_ORDER.indexOf(a.weekday as never) - WEEK_ORDER.indexOf(b.weekday as never) ||
                a.startMinute - b.startMinute,
            ),
        }))
        .filter((g) => g.slots.length);

      const links = await this.centers.courseTeachers(
        tx,
        page.courses.map((c) => c.id),
      );
      const courses = page.courses.map((c) => ({
        ...c,
        teacherIds: links
          .filter((l) => l.courseId === c.id && memberOf.has(l.teacherUserId))
          .map((l) => memberOf.get(l.teacherUserId)!),
      }));
      return {
        ...page,
        kind: 'CENTER',
        subjects: distinct([...groups, ...courses, ...page.books].map((c) => c.subject)),
        grades: distinct([...groups, ...courses, ...page.books].map((c) => c.grade)),
        branches,
        teachers,
        groups,
        courses,
        acceptsBookings: (await this.profiles.profile(tx, workspace.id))?.acceptsBookings ?? true,
      };
    });
  }

  async course(slug: string, courseId: string): Promise<PublicCourse> {
    return this.cached(slug, `course:${courseId}`, async (tx, workspace, now) => {
      const [course] = await this.read.liveCourses(tx, now, courseId);
      if (!course) throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
      const lessons = await this.withQuestions(
        tx,
        (await this.read.lessons(tx, [course.id])).filter((l) => released(course, l, now)),
      );
      const live = await this.exams.liveSummaries(
        tx,
        lessons.filter((l) => l.kind === 'LIVE').map((l) => l.id),
      );
      const units = (await this.read.units(tx, [course.id]))
        .map((u) => ({
          id: u.id,
          title: u.title,
          lessons: lessons
            .filter((l) => l.unitId === u.id)
            .map((l) => ({
              id: l.id,
              kind: l.kind,
              title: l.title,
              isFreePreview: l.isFreePreview,
              startsAt: live.get(l.id)?.startsAt ?? null,
            })),
        }))
        // A unit with nothing to show yet is left out, as students would find it empty.
        .filter((u) => u.lessons.length);
      const rating = (await this.reviews.publicRatings(tx, workspace.id)).get(course.id) ?? null;
      return {
        ...card(course, units.length, lessons, rating),
        units,
        teacher: await this.summary(tx, workspace),
        transfer: await this.transfer(tx, workspace.id, course),
        books: (await this.read.liveBooks(tx, { courseId: course.id })).map((b) =>
          this.bookCard(b),
        ),
        reviews: rating
          ? await this.reviews.written(tx, course.id)
          : { data: [], nextCursor: null },
      };
    });
  }

  /** More of a live course's written ratings (M2.4c), past the ones on its page. */
  async courseReviews(slug: string, courseId: string, cursor: string): Promise<PublicReviewPage> {
    return this.cached(slug, `reviews:${courseId}:${cursor}`, async (tx, workspace, now) => {
      const [course] = await this.read.liveCourses(tx, now, courseId);
      if (!course) throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
      const shown = (await this.reviews.publicRatings(tx, workspace.id)).has(course.id);
      return shown ? this.reviews.written(tx, course.id, cursor) : { data: [], nextCursor: null };
    });
  }

  /** A published book's page (M1.6b), with the live courses it goes with. */
  async book(slug: string, bookId: string): Promise<PublicBook> {
    return this.cached(slug, `book:${bookId}`, async (tx, workspace, now) => {
      const [book] = await this.read.liveBooks(tx, { bookId });
      if (!book) throw new AppError('BOOK_NOT_FOUND', HttpStatus.NOT_FOUND);
      const linked = new Set(await this.read.bookCourseIds(tx, book.id));
      const courses = (await this.read.liveCourses(tx, now))
        .filter((c) => linked.has(c.id))
        .map((c) => ({ id: c.id, title: c.title }));
      return {
        ...this.bookCard(book),
        description: book.description,
        edition: await this.read.edition(tx, book.id),
        courses,
        teacher: await this.summary(tx, workspace),
        transfer: await this.transfer(tx, workspace.id, book),
      };
    });
  }

  /**
   * The sample file of a published book, for anyone (M1.6b). Not cached: the caller signs a fresh
   * short-lived address for it each time.
   */
  async bookSample(
    slug: string,
    bookId: string,
  ): Promise<{ workspaceId: string; assetId: string }> {
    return this.database.transaction(async (tx) => {
      const workspace = await this.read.activeWorkspace(tx, slug.toLowerCase());
      if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
      await setWorkspaceScope(tx, workspace.id);
      const [book] = await this.read.liveBooks(tx, { bookId });
      if (!book?.samplePages || !book.sampleAssetId) {
        throw new AppError('BOOK_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      return { workspaceId: workspace.id, assetId: book.sampleAssetId };
    }, {});
  }

  private async transfer(tx: Tx, workspaceId: string, row: PriceColumns): Promise<boolean> {
    return publicPrice(row) !== null && (await this.sales.takesTransfers(tx, workspaceId));
  }

  private bookCard(b: BookRow): PublicBookCard {
    return {
      id: b.id,
      title: b.title,
      grade: { ar: b.gradeAr, en: b.gradeEn },
      subject: { ar: b.subjectAr, en: b.subjectEn },
      coverUrl: b.coverRef ? this.photos.url(b.coverRef) : null,
      pageCount: b.pageCount,
      // A sample shows only once it has been cut.
      samplePages: b.sampleAssetId ? b.samplePages : 0,
      alsoPrinted: b.alsoPrinted,
      publishedAt: b.publishedAt!.toISOString(),
      price: publicPrice(b),
    };
  }

  private async summary(tx: Tx, workspace: Workspace): Promise<PublicTeacherSummary> {
    const profile = await this.profiles.profile(tx, workspace.id);
    return {
      kind: workspace.type,
      slug: workspace.slug,
      name: workspace.name,
      headline: profile?.headline ?? null,
      photoUrl: profile?.photoRef ? this.photos.url(profile.photoRef) : null,
      whatsapp: profile?.whatsapp ?? null,
    };
  }

  /** Finds the workspace, then serves from the cache or builds and caches the answer. */
  private async cached<T>(
    slug: string,
    part: string,
    build: (tx: Tx, workspace: Workspace, now: Date) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(async (tx) => {
      const workspace = await this.read.activeWorkspace(tx, slug.toLowerCase());
      if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
      const hit = await this.cache.get<T>(workspace.id, part);
      if (hit) return hit;
      await setWorkspaceScope(tx, workspace.id);
      const now = new Date();
      const value = await build(tx, workspace, now);
      const next = await this.read.nextChange(tx, now);
      const seconds = next
        ? Math.min(PUBLIC_CACHE_SECONDS, (next.getTime() - now.getTime()) / 1000)
        : PUBLIC_CACHE_SECONDS;
      await this.cache.set(workspace.id, part, value, seconds);
      return value;
    }, {});
  }
}

function released(course: LiveCourse, lesson: LessonRow, now: Date): boolean {
  return isLessonReleased(course, lesson, now);
}

function card(
  c: LiveCourse,
  unitCount: number,
  items: LessonRow[],
  rating: CourseRating | null,
): PublicCourseCard {
  // Counts are of lessons; exams show inside the course page (M3.2).
  const shown = items.filter((l) => l.kind === 'LESSON');
  return {
    id: c.id,
    title: c.title,
    kind: c.kind,
    description: c.description,
    grade: { ar: c.gradeAr, en: c.gradeEn },
    subject: { ar: c.subjectAr, en: c.subjectEn },
    unitCount,
    lessonCount: shown.length,
    freeLessonCount: shown.filter((l) => l.isFreePreview).length,
    publishedAt: c.publishAt!.toISOString(),
    price: publicPrice(c),
    rating,
  };
}

interface PriceColumns {
  pricePiasters: number | null;
  accessKind: AccessTerms['kind'] | null;
  accessUntil: string | null;
  accessDays: number | null;
  installmentCount: number | null;
  installmentDays: number | null;
  giftable: boolean | null;
}

/**
 * The price visitors see (M2.1), or null when not for sale. A price whose access ends on a day
 * already past is not shown: nobody could buy it.
 */
function publicPrice(row: PriceColumns): PublicPrice | null {
  if (row.pricePiasters === null || row.accessKind === null) return null;
  const access = termsOf({ ...row, accessKind: row.accessKind });
  const today = cairoToday();
  if (access.kind === 'UNTIL_DATE' && access.until < today) return null;
  const { pricePiasters } = row;
  const installments = offerOf(pricePiasters, access, splitOf(row), today);
  return {
    pricePiasters,
    access,
    ...(installments && { installments }),
    ...(row.giftable && { giftable: true as const }),
  };
}

function localized(n: { ar: string; en: string }): LocalizedName {
  return { ar: n.ar, en: n.en };
}

function distinct(names: LocalizedName[]): LocalizedName[] {
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.ar) && !!seen.add(n.ar));
}
