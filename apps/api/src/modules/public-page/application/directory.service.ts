import { Injectable, Logger } from '@nestjs/common';
import {
  DIRECTORY_PAGE_SIZE,
  type DirectoryEntry,
  type DirectoryQuery,
  type LocalizedName,
  type PublicCenter,
  type PublicTeacher,
  type TeacherDirectory,
} from '@edu/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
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

/**
 * The students' teacher directory (D102): every active teacher and center that is listed and has
 * something to show, from their cached public pages. The student's own teachers come first. On a
 * center's own platform it lists the center's teachers; on a teacher's platform, nobody.
 */
@Injectable()
export class DirectoryService {
  private readonly logger = new Logger(DirectoryService.name);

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
    const all = platform ? await this.ofPlatform(platform.workspaceId) : await this.everyone();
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

  /** The whole directory, from the cache or built from every listed page. */
  private async everyone(): Promise<Listed[]> {
    const hit = await this.cache.get<Listed[]>();
    if (hit) return hit;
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
    const entries: Listed[] = [];
    for (let i = 0; i < listed.length; i += BUILD_AT_ONCE) {
      const built = await Promise.all(
        listed.slice(i, i + BUILD_AT_ONCE).map((w) => this.entry(w.id, w.slug, w.type)),
      );
      entries.push(...built.filter((e) => !!e));
    }
    await this.cache.set(entries);
    return entries;
  }

  private async entry(
    workspaceId: string,
    slug: string,
    type: 'TEACHER' | 'CENTER',
  ): Promise<Listed | null> {
    try {
      const page =
        type === 'CENTER' ? await this.pages.center(slug) : await this.pages.teacher(slug);
      const center = page.kind === 'CENTER' ? (page as PublicCenter) : null;
      const groupCount = center?.groups.length ?? 0;
      // An empty page helps no student.
      if (!page.courses.length && !page.books.length && !groupCount) return null;
      return {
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

/** For matching names: lower case, and the Arabic letters people type in more than one way. */
function simple(text: string): string {
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function distinct(names: LocalizedName[]): LocalizedName[] {
  const seen = new Map<string, LocalizedName>();
  for (const n of names) if (!seen.has(n.ar)) seen.set(n.ar, { ar: n.ar, en: n.en });
  return [...seen.values()];
}
