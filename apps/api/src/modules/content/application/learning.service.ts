import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  COMPLETE_RATIO,
  type ContinueItem,
  type CourseAccess,
  type FileLink,
  type Heartbeat,
  type HeartbeatResult,
  isLessonReleased,
  type LearnLesson,
  type LearnLessonItem,
  markPieces,
  MAX_PLAYBACK_RATE,
  percentOf,
  type PlayTicket,
  rangesLength,
  watchedSeconds,
  watermarkText,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import type { CourseRow, LessonRow } from '../infrastructure/content.schema.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { editionFor } from '../domain/book-editions.js';
import { BookRepository } from '../infrastructure/book.repository.js';
import { LearningRepository, type WatchWorkspace } from '../infrastructure/learning.repository.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { CourseOrder, type CoursePlace, orderLocked } from './course-order.service.js';
import { EXAM_ITEMS, type ExamItems } from './exam-items.port.js';
import { MEDIA_STORAGE, type MediaStorage } from './media-storage.port.js';
import { stored } from './media.service.js';
import { VideoStreams } from './video-streams.js';

/** Same life as other play addresses (M1.2). */
const FILE_URL_TTL_SECONDS = 3 * 3600;
/** Slack for network delays between two reports. */
const REPORT_SLACK_SECONDS = 5;
/** Below this, or this close to the end, a video starts from the beginning. */
const RESUME_MARGIN_SECONDS = 5;
/** Courses shown under "continue where you stopped". */
const CONTINUE_LIMIT = 3;

const PLAYS: RateLimit = { name: 'learn-play-user', limit: 30, windowSeconds: 60 };
const REPORTS: RateLimit = { name: 'learn-report-user', limit: 40, windowSeconds: 60 };

interface Scope {
  workspace: WatchWorkspace;
  userId: string;
  /** On the teacher's team: sees every lesson, and watching is not counted. */
  staff: boolean;
}

/**
 * Watching lessons (M1.5a). Students open free lessons of live courses, and every released lesson
 * of a course they hold access to (M2.1b); the teacher's team opens any lesson as a preview. Progress counts the pieces of
 * video actually watched; reports cannot claim more than the time passed allows at 2× speed.
 */
@Injectable()
export class LearningService {
  constructor(
    private readonly database: DatabaseService,
    private readonly content: ContentRepository,
    private readonly media: MediaRepository,
    private readonly learning: LearningRepository,
    private readonly books: BookRepository,
    private readonly access: WorkspaceAccessService,
    private readonly limiter: RateLimiter,
    private readonly holdings: AccessLookup,
    private readonly order: CourseOrder,
    private readonly streams: VideoStreams,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(EXAM_ITEMS) private readonly exams: ExamItems,
  ) {}

  async lesson(slug: string, lessonId: string): Promise<LearnLesson> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const viewed = await this.viewable(tx, scope, lessonId);
      const { course, lesson, holds } = viewed;
      // What is finished, and what waits in a fixed order (M3.4).
      const place =
        viewed.place ??
        (await this.order.place(tx, course, { userId: scope.userId, staff: scope.staff, holds }));
      const units = await this.content.listUnits(tx, course.id);
      // Exams and assignments are listed too and open on their own page (M3.2, M3.5); an exam
      // without questions and a live class without a time (M7.1) are left out.
      const allItems = await this.content.listLessons(tx, course.id);
      const empty = await this.exams.empty(
        tx,
        allItems.filter((l) => l.kind !== 'LESSON').map((l) => l.id),
      );
      const shown = allItems.filter(
        (l) => (scope.staff || isLessonReleased(course, l)) && !empty.has(l.id),
      );
      const progress = new Map(
        (
          await this.learning.lessonProgress(
            tx,
            scope.userId,
            shown.map((l) => l.id),
          )
        ).map((p) => [p.lessonId, p]),
      );
      const item = (l: LessonRow): LearnLessonItem => ({
        id: l.id,
        kind: l.kind,
        title: l.title,
        isFreePreview: l.isFreePreview,
        canWatch: scope.staff || holds || l.isFreePreview,
        percent: progress.get(l.id)?.percent ?? 0,
        completed: place.finished.has(l.id),
        orderLocked: place.blocks.has(l.id),
      });
      const outline = units
        .map((u) => ({
          id: u.id,
          title: u.title,
          lessons: shown.filter((l) => l.unitId === u.id).map(item),
        }))
        .filter((u) => u.lessons.length);
      const watchable = outline
        .flatMap((u) => u.lessons)
        .filter((l) => l.canWatch && l.kind === 'LESSON');
      const at = watchable.findIndex((l) => l.id === lesson.id);

      const files = (await this.media.forLessons(tx, [lesson.id]))
        .map((m) => m.asset)
        .filter((a) => a.status === 'READY');
      const videos = files.filter((a) => a.kind === 'VIDEO');
      const videoProgress = new Map(
        (
          await this.learning.mediaProgress(
            tx,
            scope.userId,
            videos.map((v) => v.id),
          )
        ).map((p) => [p.mediaAssetId, p]),
      );
      const own = progress.get(lesson.id);
      // Exams the teacher placed after a video of this lesson (M3.4b), as the outline shows them.
      const shownItems = new Map(outline.flatMap((u) => u.lessons).map((l) => [l.id, l]));
      const examsAfter = (videoId: string) =>
        [...place.ties]
          .filter(([examId, t]) => t.videoId === videoId && shownItems.get(examId)?.canWatch)
          .map(([examId]) => shownItems.get(examId)!)
          .map((e) => ({
            id: e.id,
            title: e.title,
            completed: e.completed,
            orderLocked: e.orderLocked,
          }));
      return {
        course: {
          id: course.id,
          title: course.title,
          teacher: { slug: scope.workspace.slug, name: scope.workspace.name },
        },
        lesson: {
          id: lesson.id,
          title: lesson.title,
          description: lesson.description,
          unitTitle: units.find((u) => u.id === lesson.unitId)?.title ?? '',
          percent: own?.percent ?? 0,
          completed: !!own?.completedAt,
        },
        videos: videos.map((v) => ({
          id: v.id,
          fileName: v.fileName,
          durationSeconds: v.durationSeconds ?? 0,
          percent: percentOf(videoProgress.get(v.id)?.watchedSeconds ?? 0, v.durationSeconds ?? 0),
          positionSeconds: videoProgress.get(v.id)?.positionSeconds ?? 0,
          orderLocked: place.videoBlocks.has(v.id),
          waitsFor: place.videoBlocks.get(v.id) ?? null,
          examsAfter: examsAfter(v.id),
        })),
        documents: files
          .filter((a) => a.kind === 'DOCUMENT')
          .map((d) => ({ id: d.id, fileName: d.fileName, sizeBytes: d.sizeBytes })),
        outline,
        previousId: at > 0 ? watchable[at - 1].id : null,
        nextId: at >= 0 && at < watchable.length - 1 ? watchable[at + 1].id : null,
        preview: scope.staff,
        fixedOrder: course.fixedOrder,
      };
    });
  }

  /** Opens a video: a signed address and a watch session for the reports. */
  async play(slug: string, mediaId: string): Promise<PlayTicket> {
    const scope = await this.scope(slug);
    await this.limiter.hit(PLAYS, scope.userId);
    return this.inScope(scope, async (tx) => {
      const { asset, lessonId } = await this.file(tx, scope, mediaId, 'VIDEO');
      const context = requestContext.get();
      const session = await this.learning.insertSession(tx, {
        workspaceId: scope.workspace.id,
        userId: scope.userId,
        mediaAssetId: asset.id,
        lessonId,
        authSessionId: context?.sessionId ?? null,
        ip: context?.ip ?? null,
        userAgent: context?.userAgent?.slice(0, 300) ?? null,
        isStaff: scope.staff,
      });
      const duration = asset.durationSeconds ?? 0;
      const [progress] = await this.learning.mediaProgress(tx, scope.userId, [asset.id]);
      // Shown to the team too, so the teacher sees what students see.
      const viewer = scope.workspace.watermark
        ? await this.learning.viewer(tx, scope.userId)
        : undefined;
      const position = progress?.positionSeconds ?? 0;
      return {
        url: await this.storage.fileUrl(stored(asset), FILE_URL_TTL_SECONDS),
        streamUrl: await this.streams.addressOf(tx, asset.id, FILE_URL_TTL_SECONDS),
        sessionId: session.id,
        durationSeconds: duration,
        resumeAt:
          position >= RESUME_MARGIN_SECONDS && position < duration - RESUME_MARGIN_SECONDS
            ? position
            : 0,
        watermark: viewer ? watermarkText(viewer.fullName, viewer.phone, viewer.email) : null,
      };
    });
  }

  async documentUrl(slug: string, mediaId: string): Promise<FileLink> {
    const scope = await this.scope(slug);
    await this.limiter.hit(PLAYS, scope.userId);
    return this.inScope(scope, async (tx) => {
      const { asset } = await this.file(tx, scope, mediaId, 'DOCUMENT');
      return { url: await this.storage.fileUrl(stored(asset), FILE_URL_TTL_SECONDS) };
    });
  }

  /** A report from the player: what was played since the last one, and where it is now. */
  async heartbeat(slug: string, sessionId: string, input: Heartbeat): Promise<HeartbeatResult> {
    const scope = await this.scope(slug);
    await this.limiter.hit(REPORTS, scope.userId);
    return this.inScope(scope, async (tx) => {
      const session = await this.learning.lockSession(tx, sessionId, scope.userId);
      if (!session || !session.lessonId) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
      const asset = await this.media.findAsset(tx, session.mediaAssetId);
      if (!asset) throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
      const duration = asset.durationSeconds ?? 0;
      const ranges = input.ranges;
      const claimed = rangesLength(
        ranges.map(([s, e]) => [Math.min(s, duration), Math.min(e, duration)]),
      );
      const elapsed = (Date.now() - session.lastSeenAt.getTime()) / 1000;
      // More than the time passed allows: the stretch is not counted (the position still is).
      const accepted = claimed <= elapsed * MAX_PLAYBACK_RATE + REPORT_SLACK_SECONDS;
      await this.learning.touchSession(
        tx,
        session.id,
        accepted ? Math.min(claimed, elapsed + REPORT_SLACK_SECONDS) : 0,
      );
      if (session.isStaff) {
        return { videoPercent: 0, lessonPercent: 0, lessonCompleted: false, takenOver: false };
      }
      const takenOver =
        scope.workspace.singleStream && (await this.learning.playsElsewhere(tx, session));

      const [before] = await this.learning.mediaProgress(tx, scope.userId, [asset.id]);
      const pieces = markPieces(before?.watchedPieces ?? '', accepted ? ranges : [], duration);
      const watched = watchedSeconds(pieces, duration);
      await this.learning.saveMediaProgress(tx, {
        userId: scope.userId,
        mediaAssetId: asset.id,
        workspaceId: scope.workspace.id,
        lessonId: session.lessonId,
        watchedPieces: pieces,
        watchedSeconds: watched,
        positionSeconds: Math.round(Math.min(input.positionSeconds, duration)),
      });
      const lesson = await this.lessonTotals(tx, scope, session.lessonId, asset.id);
      return { videoPercent: percentOf(watched, duration), ...lesson, takenOver };
    });
  }

  /** "I finished this lesson", for a lesson with files and no video. */
  async complete(slug: string, lessonId: string): Promise<HeartbeatResult> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const { course, lesson } = await this.viewable(tx, scope, lessonId);
      const files = await this.media.forLessons(tx, [lesson.id]);
      if (files.some((f) => f.asset.kind === 'VIDEO' && f.asset.status === 'READY')) {
        throw new AppError('LESSON_HAS_VIDEO', HttpStatus.CONFLICT);
      }
      const finished = {
        videoPercent: 0,
        lessonPercent: 100,
        lessonCompleted: true,
        takenOver: false,
      };
      if (scope.staff) return finished;
      await this.learning.saveLessonProgress(tx, {
        userId: scope.userId,
        lessonId: lesson.id,
        workspaceId: scope.workspace.id,
        courseId: course.id,
        percent: 100,
        lastMediaId: null,
        completedAt: new Date(),
      });
      return finished;
    });
  }

  /**
   * What the signed-in student holds for a course or book (M2.1b), shown on its public page:
   * `endsOn` is its last day (null: never ends); null when they hold nothing.
   */
  async holding(slug: string, target: AccessTarget): Promise<CourseAccess | null> {
    const scope = await this.scope(slug);
    return this.inScope(scope, async (tx) => {
      const held = await this.holdings.holding(tx, scope.userId, target);
      if (!held) return null;
      if (target.kind !== 'BOOK') return { endsOn: held.endsOn };
      const [book] = await this.learning.booksByIds(tx, [target.id]);
      const reads = editionFor(held.edition, await this.books.editions(tx, [target.id]));
      return { endsOn: held.endsOn, newEdition: !!book && reads < book.edition };
    });
  }

  /**
   * "Continue where you stopped" (M1.5b): per course, the lesson last watched if not done, else the
   * next one the student can open. Newest first, at most three courses.
   */
  async continueWatching(): Promise<ContinueItem[]> {
    const userId = currentUserId();
    const rows = await this.database.transaction(
      (tx) => this.learning.recentProgress(tx, userId, 30),
      { userId },
    );
    const items: ContinueItem[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (items.length >= CONTINUE_LIMIT) break;
      if (seen.has(row.courseId) || !shownOnPlatform(row.workspaceId)) continue;
      seen.add(row.courseId);
      const item = await this.database.transaction(
        async (tx) => {
          const workspace = await this.learning.activeWorkspaceById(tx, row.workspaceId);
          const course = workspace && (await this.content.findCourse(tx, row.courseId));
          if (!workspace || !course) return null;
          const units = await this.content.listUnits(tx, course.id);
          const lessons = await this.content.listLessons(tx, course.id, 'LESSON');
          const holds = !!(await this.holdings.holding(tx, userId, {
            kind: 'COURSE',
            id: course.id,
          }));
          const open = units.flatMap((u) =>
            lessons.filter(
              (l) => l.unitId === u.id && (holds || l.isFreePreview) && isLessonReleased(course, l),
            ),
          );
          const progress = new Map(
            (
              await this.learning.lessonProgress(
                tx,
                userId,
                open.map((l) => l.id),
              )
            ).map((p) => [p.lessonId, p]),
          );
          const at = open.findIndex((l) => l.id === row.lessonId);
          if (at < 0) return null;
          const lesson = open.slice(at).find((l) => !progress.get(l.id)?.completedAt);
          if (!lesson) return null;
          return {
            teacher: { slug: workspace.slug, name: workspace.name },
            course: { id: course.id, title: course.title },
            lesson: {
              id: lesson.id,
              title: lesson.title,
              percent: progress.get(lesson.id)?.percent ?? 0,
            },
            done: open.filter((l) => progress.get(l.id)?.completedAt).length,
            total: open.length,
            updatedAt: row.updatedAt.toISOString(),
          };
        },
        { workspaceId: row.workspaceId, userId },
      );
      if (item) items.push(item);
    }
    return items;
  }

  // ---- Helpers ----

  /** Recounts a lesson from its videos' progress and saves it. */
  private async lessonTotals(tx: Tx, scope: Scope, lessonId: string, lastMediaId: string) {
    const lesson = (await this.content.findLesson(tx, lessonId))!;
    const videos = (await this.media.forLessons(tx, [lessonId]))
      .map((m) => m.asset)
      .filter((a) => a.kind === 'VIDEO' && a.status === 'READY');
    const progress = await this.learning.mediaProgress(
      tx,
      scope.userId,
      videos.map((v) => v.id),
    );
    const total = videos.reduce((sum, v) => sum + (v.durationSeconds ?? 0), 0);
    const watched = progress.reduce((sum, p) => sum + p.watchedSeconds, 0);
    const percent = percentOf(watched, total);
    const done = total > 0 && watched >= total * COMPLETE_RATIO;
    const saved = await this.learning.saveLessonProgress(tx, {
      userId: scope.userId,
      lessonId,
      workspaceId: scope.workspace.id,
      courseId: lesson.courseId,
      percent,
      lastMediaId,
      completedAt: done ? new Date() : null,
    });
    return { lessonPercent: saved.percent, lessonCompleted: !!saved.completedAt };
  }

  /** Where the viewer stands on a lesson they may open, for the student's assistant (M10.4b). */
  async open(
    slug: string,
    lessonId: string,
  ): Promise<{ workspaceId: string; staff: boolean; course: CourseRow; lesson: LessonRow }> {
    const scope = await this.scope(slug);
    const { course, lesson } = await this.inScope(scope, (tx) =>
      this.viewable(tx, scope, lessonId),
    );
    return { workspaceId: scope.workspace.id, staff: scope.staff, course, lesson };
  }

  /**
   * A lesson the viewer may open: staff any; students a released lesson of a live course that is
   * free or in a course they hold access to (M2.1b). `holds` says whether they hold the course.
   */
  private async viewable(
    tx: Tx,
    scope: Scope,
    lessonId: string,
  ): Promise<{ course: CourseRow; lesson: LessonRow; holds: boolean; place?: CoursePlace }> {
    const lesson = await this.content.findLesson(tx, lessonId, 'LESSON');
    const course = lesson && (await this.content.findCourse(tx, lesson.courseId));
    if (!lesson || !course) throw new AppError('LESSON_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (scope.staff) return { course, lesson, holds: false };
    // Not shown to students at all: as if it did not exist.
    if (!isLessonReleased(course, lesson))
      throw new AppError('LESSON_NOT_FOUND', HttpStatus.NOT_FOUND);
    const holds = !!(await this.holdings.holding(tx, scope.userId, {
      kind: 'COURSE',
      id: course.id,
    }));
    if (!lesson.isFreePreview && !holds) {
      throw new AppError('LESSON_LOCKED', HttpStatus.FORBIDDEN, {
        extensions: { courseId: course.id },
      });
    }
    // A fixed order (M3.4): an earlier lesson or exam must be finished first.
    if (!course.fixedOrder) return { course, lesson, holds };
    const place = await this.order.place(tx, course, { userId: scope.userId, staff: false, holds });
    const before = place.blocks.get(lesson.id);
    if (before) throw orderLocked(course.id, before);
    return { course, lesson, holds, place };
  }

  private async file(
    tx: Tx,
    scope: Scope,
    mediaId: string,
    kind: 'VIDEO' | 'DOCUMENT',
  ): Promise<{ asset: MediaAssetRow; lessonId: string }> {
    const asset = await this.media.findAsset(tx, mediaId);
    const link = asset && (await this.media.lessonOf(tx, asset.id));
    if (!asset || !link || asset.kind !== kind)
      throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
    const { course, place } = await this.viewable(tx, scope, link.lessonId);
    if (asset.status !== 'READY') throw new AppError('MEDIA_NOT_READY', HttpStatus.CONFLICT);
    // A fixed order: a video after an exam in its lesson waits for that exam (M3.4b).
    const before = place?.videoBlocks.get(asset.id);
    if (before) throw orderLocked(course.id, before);
    return { asset, lessonId: link.lessonId };
  }

  private async scope(slug: string): Promise<Scope> {
    const userId = currentUserId();
    const workspace = await this.database.transaction(
      (tx) => this.learning.activeWorkspace(tx, slug),
      {},
    );
    if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const access = await this.access.resolve(workspace.id, userId);
    return { workspace, userId, staff: !!access?.permissions.includes('content.course.view') };
  }

  private inScope<T>(scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, { workspaceId: scope.workspace.id, userId: scope.userId });
  }
}
