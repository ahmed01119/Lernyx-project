import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  DIRECTORY_PAGE_SIZE,
  type DirectoryEntry,
  type DirectoryQuery,
  EXPLORE_PAGE_SIZE,
  type ExploreBook,
  type ExploreCourse,
  type ExplorePage,
  type ExploreQuery,
  type ExploreTeacher,
  type PublicCenter,
  type PublicTeacher,
  type TeacherDirectory,
} from '@edu/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { compare, distinct, type Findable, matches, simple } from '../domain/explore.js';
import { PublicCenterRepository } from '../infrastructure/public-center.repository.js';
import { PublicPageRepository } from '../infrastructure/public-page.repository.js';
import { DirectoryCache } from './directory.cache.js';
import { PublicReadService } from './public-read.service.js';

/** Pages built side by side while the directory is rebuilt. */
const BUILD_AT_ONCE = 8;
/** Holdings read for "mine": far above what one student collects. */
const HOLDINGS_MAX = 300;

/** A directory card before it knows its reader. */
type Listed = Omit<DirectoryEntry, 'mine'> & { workspaceId: string };

/** Everything listed on the platform: what the directory and the explore page read. */
interface Everything {
  teachers: Listed[];
  courses: ExploreCourse[];
  books: ExploreBook[];
}

/**
 * The students' teacher directory (D102): every active teacher and center that is listed and has
 * something to show, from their cached public pages. The student's own teachers come first. On a
 * center's own platform it lists the center's teachers; on a teacher's platform, nobody.
 *
 * The explore page (M9.3) finds their courses and books too, for anyone, on Lernova itself only.
 */
@Injectable()
export class DirectoryService {
  private readonly logger = new Logger(DirectoryService.name);
  /** The build under way in this process, by generation: visitors arriving together share it. */
  private readonly building = new Map<string, Promise<Everything>>();

  constructor(
    private readonly database: DatabaseService,
    private readonly pages: PublicReadService,
    private readonly profiles: PublicPageRepository,
    private readonly centers: PublicCenterRepository,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
    private readonly cache: DirectoryCache,
  ) {}

  async list(query: DirectoryQuery): Promise<TeacherDirectory> {
    const userId = currentUserId();
    const platform = requestContext.get()?.platform;
    const all = platform
      ? await this.ofPlatform(platform.workspaceId)
      : (await this.everything()).teachers;
    const { mine, grade } = await this.database.transaction(
      async (tx) => {
        const held = await this.holdings.everythingOf(tx, userId, HOLDINGS_MAX);
        const gradeId = await this.accounts.studentGrade(tx, userId);
        const names = gradeId ? await this.centers.names(tx, [], [gradeId]) : null;
        return {
          mine: new Set(held.map((h) => h.workspaceId)),
          grade: names?.grades[0] ?? null,
        };
      },
      { userId },
    );

    const subjects = distinct(all.flatMap((e) => e.subjects));
    const grades = distinct(all.flatMap((e) => e.grades));
    const own = grade && grades.some((g) => g.ar === grade.ar) ? grade.ar : null;
    const gradeAr = query.grade === undefined ? own : query.grade || null;
    const words = query.q ? simple(query.q) : '';
    const found = all
      .filter(
        (e) =>
          (!query.subject || e.subjects.some((s) => s.ar === query.subject)) &&
          (!gradeAr || e.grades.some((g) => g.ar === gradeAr)) &&
          (!words || simple(e.name).includes(words)),
      )
      .map(({ workspaceId, ...e }) => ({ ...e, mine: !e.teacherId && mine.has(workspaceId) }))
      .sort(
        (a, b) =>
          Number(b.mine) - Number(a.mine) ||
          size(b) - size(a) ||
          a.name.localeCompare(b.name, 'ar'),
      );
    const from = Number(query.cursor ?? 0);
    const to = from + DIRECTORY_PAGE_SIZE;
    return {
      items: found.slice(from, to),
      nextCursor: to < found.length ? String(to) : null,
      total: found.length,
      subjects,
      grades,
      grade: gradeAr,
    };
  }

  /** Courses, books or teachers matching the words and filters, for anyone (M9.3). */
  async explore(query: ExploreQuery): Promise<ExplorePage> {
    // A teacher's own platform shows that teacher only (D84).
    if (requestContext.get()?.platform) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const all = await this.everything();
    const courses = pick(all.courses, ofCourse, query);
    const books = pick(all.books, ofBook, query);
    const teachers = pick(all.teachers, ofTeacher, query);
    // Teachers have no day of their own: the larger pages come first, as in the directory.
    if (query.sort !== 'RATING') {
      teachers.sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name, 'ar'));
    }

    const from = Number(query.cursor ?? 0);
    const to = from + EXPLORE_PAGE_SIZE;
    const total = { COURSE: courses.length, BOOK: books.length, TEACHER: teachers.length };
    const page = <T>(kind: ExploreQuery['kind'], items: T[]) =>
      kind === query.kind ? items.slice(from, to) : [];
    const listed =
      query.kind === 'TEACHER'
        ? all.teachers.map(ofTeacher)
        : query.kind === 'BOOK'
          ? all.books.map(ofBook)
          : all.courses.map(ofCourse);
    return {
      courses: page('COURSE', courses),
      books: page('BOOK', books),
      teachers: page('TEACHER', teachers).map(
        ({ workspaceId: _, teacherId: __, ...teacher }) => teacher,
      ),
      total,
      nextCursor: to < total[query.kind] ? String(to) : null,
      subjects: distinct(listed.flatMap((i) => i.subjects)),
      grades: distinct(listed.flatMap((i) => i.grades)),
    };
  }

  /** From the cache, or built from every listed page. An old one is shown while it is rebuilt. */
  private async everything(): Promise<Everything> {
    const generation = await this.cache.generation();
    const hit = await this.cache.get<Everything>(generation);
    if (!hit) return this.build(generation);
    if (hit.stale && (await this.cache.claim(generation))) {
      this.build(generation).catch((error: unknown) =>
        this.logger.warn(`Directory not rebuilt: ${String(error)}`),
      );
    }
    return hit.value;
  }

  private build(generation: string): Promise<Everything> {
    const running = this.building.get(generation);
    if (running) return running;
    const build = this.collect()
      .then(async (all) => {
        await this.cache.set(generation, all);
        return all;
      })
      .finally(() => this.building.delete(generation));
    this.building.set(generation, build);
    return build;
  }

  private async collect(): Promise<Everything> {
    const active = await this.database.db
      .select({ id: workspaces.id, slug: workspaces.slug, type: workspaces.type })
      .from(workspaces)
      .where(and(eq(workspaces.status, 'ACTIVE'), isNull(workspaces.deletedAt)));
    // Profiles are kept per workspace: one transaction moves from one scope to the next.
    const listed = await this.database.transaction(async (tx) => {
      const keep: typeof active = [];
      for (const w of active) {
        await setWorkspaceScope(tx, w.id);
        if ((await this.profiles.profile(tx, w.id))?.inDirectory ?? true) keep.push(w);
      }
      return keep;
    }, {});
    const all: Everything = { teachers: [], courses: [], books: [] };
    for (let i = 0; i < listed.length; i += BUILD_AT_ONCE) {
      const built = await Promise.all(
        listed.slice(i, i + BUILD_AT_ONCE).map((w) => this.entry(w.id, w.slug, w.type)),
      );
      for (const one of built) {
        if (!one) continue;
        all.teachers.push(one.teacher);
        all.courses.push(...one.courses);
        all.books.push(...one.books);
      }
    }
    return all;
  }

  private async entry(
    workspaceId: string,
    slug: string,
    type: 'TEACHER' | 'CENTER',
  ): Promise<{ teacher: Listed; courses: ExploreCourse[]; books: ExploreBook[] } | null> {
    try {
      const page =
        type === 'CENTER' ? await this.pages.center(slug) : await this.pages.teacher(slug);
      const center = page.kind === 'CENTER' ? (page as PublicCenter) : null;
      const groupCount = center?.groups.length ?? 0;
      // An empty page helps no student.
      if (!page.courses.length && !page.books.length && !groupCount) return null;
      const by: ExploreTeacher = {
        kind: page.kind,
        slug: page.slug,
        name: page.name,
        photoUrl: page.photoUrl,
      };
      const teacher: Listed = {
        workspaceId,
        kind: page.kind,
        slug: page.slug,
        teacherId: null,
        name: page.name,
        headline: page.headline,
        photoUrl: page.photoUrl,
        subjects: page.subjects,
        grades: page.grades,
        courseCount: page.courses.length,
        bookCount: page.books.length,
        teacherCount: center?.teachers.length ?? 0,
        groupCount,
        rating: rating(page),
      };
      return {
        teacher,
        // The cards hold no long text: it stays on the course's own page.
        courses: page.courses.map((c) => ({
          id: c.id,
          title: c.title,
          kind: c.kind,
          description: null,
          grade: c.grade,
          subject: c.subject,
          unitCount: c.unitCount,
          lessonCount: c.lessonCount,
          freeLessonCount: c.freeLessonCount,
          publishedAt: c.publishedAt,
          price: c.price,
          rating: c.rating,
          teacher: by,
        })),
        books: page.books.map((b) => ({ ...b, teacher: by })),
      };
    } catch (error) {
      this.logger.warn(`Directory skipped ${slug}: ${String(error)}`);
      return null;
    }
  }

  /** On an own platform: a center's teachers, each with their page inside the center. */
  private async ofPlatform(workspaceId: string): Promise<Listed[]> {
    const [w] = await this.database.db
      .select({ slug: workspaces.slug, type: workspaces.type })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    if (w?.type !== 'CENTER') return [];
    const center = await this.pages.center(w.slug).catch(() => null);
    if (!center) return [];
    return center.teachers.map((t) => {
      const courses = center.courses.filter((c) => c.teacherIds.includes(t.id));
      return {
        workspaceId,
        kind: 'TEACHER' as const,
        slug: center.slug,
        teacherId: t.id,
        name: t.name,
        headline: null,
        photoUrl: null,
        subjects: t.subjects,
        grades: t.grades,
        courseCount: courses.length,
        bookCount: 0,
        teacherCount: 0,
        groupCount: center.groups.filter((g) => g.teacherId === t.id).length,
        rating: rating({ courses }),
      };
    });
  }
}

/** Over every rated course, weighted by how many rated each. */
function rating(page: Pick<PublicTeacher, 'courses'>): DirectoryEntry['rating'] {
  let count = 0;
  let sum = 0;
  for (const c of page.courses) {
    if (!c.rating) continue;
    count += c.rating.count;
    sum += c.rating.average * c.rating.count;
  }
  return count ? { average: Math.round((sum / count) * 10) / 10, count } : null;
}

function size(e: Pick<DirectoryEntry, 'courseCount' | 'bookCount' | 'groupCount'>): number {
  return e.courseCount + e.bookCount + e.groupCount;
}

/** The ones that match, in the order asked for. */
function pick<T>(items: T[], as: (item: T) => Findable, query: ExploreQuery): T[] {
  const order = compare(query.sort);
  return items
    .map((item) => ({ item, find: as(item) }))
    .filter(({ find }) => matches(find, query))
    .sort((a, b) => order(a.find, b.find))
    .map(({ item }) => item);
}

function ofCourse(c: ExploreCourse): Findable {
  return {
    names: [c.title, c.teacher.name],
    subjects: [c.subject],
    grades: [c.grade],
    free: c.freeLessonCount > 0,
    rating: c.rating,
    pricePiasters: c.price?.pricePiasters ?? null,
    publishedAt: c.publishedAt,
  };
}

function ofBook(b: ExploreBook): Findable {
  return {
    names: [b.title, b.teacher.name],
    subjects: [b.subject],
    grades: [b.grade],
    free: b.samplePages > 0,
    // Books are not rated (D85).
    rating: null,
    pricePiasters: b.price?.pricePiasters ?? null,
    publishedAt: b.publishedAt,
  };
}

function ofTeacher(t: Listed): Findable {
  return {
    names: [t.name],
    subjects: t.subjects,
    grades: t.grades,
    free: null,
    rating: t.rating,
    pricePiasters: null,
    publishedAt: null,
  };
}
