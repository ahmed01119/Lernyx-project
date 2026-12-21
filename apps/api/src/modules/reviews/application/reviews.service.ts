import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminReview,
  type adminReviewsQuerySchema,
  type CourseRating,
  type decideReviewSchema,
  type replyReviewSchema,
  type reportReviewSchema,
  reviewerName,
  type TeamReview,
  type teamReviewsQuerySchema,
  type TeamReviewSummary,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { PublicPageCache } from '../../public-page/application/public-page.cache.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import {
  ratingOf,
  type ReviewListed,
  ReviewRepository,
} from '../infrastructure/review.repository.js';
import type { CourseReviewRow } from '../infrastructure/review.schema.js';

const PAGE = 20;

interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/** Ratings for the teacher's team, who answer and report, and the Super Admin, who decides. */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReviewRepository,
    private readonly audit: AuditLogWriter,
    private readonly cache: PublicPageCache,
  ) {}

  // ---- The teacher's team ----

  async list(query: z.output<typeof teamReviewsQuerySchema>): Promise<Page<TeamReview>> {
    const { workspaceId } = actingMember();
    const rows = await this.database.transaction((tx) =>
      this.repo.list(tx, { ...query, workspaceId }, PAGE + 1),
    );
    return page(rows, toTeam);
  }

  async summary(): Promise<TeamReviewSummary> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const ratings = await this.repo.ratings(tx, workspaceId);
      const titles = await this.repo.courseTitles(tx, [...ratings.keys()]);
      const total: CourseRating['stars'] = [0, 0, 0, 0, 0];
      for (const r of ratings.values()) r.stars.forEach((n, i) => (total[i] += n));
      return {
        rating: ratings.size ? ratingOf(total) : null,
        courses: [...ratings]
          .map(([id, r]) => ({
            id,
            title: titles.get(id) ?? '',
            average: r.average,
            count: r.count,
          }))
          .sort((a, b) => b.count - a.count),
      };
    });
  }

  async reply(id: string, input: z.output<typeof replyReviewSchema>): Promise<TeamReview> {
    const { workspaceId, userId } = actingMember();
    const saved = await this.database.transaction(async (tx) => {
      const before = await this.locked(tx, id, input.version);
      if (before.hiddenReason) throw new AppError('REVIEW_HIDDEN', HttpStatus.CONFLICT);
      await this.repo.update(tx, id, {
        reply: input.reply,
        repliedAt: input.reply ? new Date() : null,
        repliedByUserId: input.reply ? userId : null,
      });
      await this.audit.record(tx, {
        action: 'review.reply',
        entityType: 'course_review',
        entityId: id,
        before: { reply: before.reply },
        after: { reply: input.reply },
      });
      return toTeam(await this.one(tx, id));
    });
    await this.cache.forget(workspaceId);
    return saved;
  }

  async report(id: string, input: z.output<typeof reportReviewSchema>): Promise<TeamReview> {
    const { userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const before = await this.locked(tx, id, input.version);
      // Once until the student changes the text: a decision is not asked for again.
      if (before.reportState) throw new AppError('REVIEW_REPORTED', HttpStatus.CONFLICT);
      await this.repo.update(tx, id, {
        reportState: 'OPEN',
        reportReason: input.reason,
        reportNote: input.note,
        reportedAt: new Date(),
        reportedByUserId: userId,
      });
      await this.audit.record(tx, {
        action: 'review.report',
        entityType: 'course_review',
        entityId: id,
        after: { reason: input.reason, note: input.note },
      });
      return toTeam(await this.one(tx, id));
    });
  }

  // ---- The Super Admin ----

  async reported(query: z.output<typeof adminReviewsQuerySchema>): Promise<Page<AdminReview>> {
    const rows = await this.database.transaction((tx) =>
      this.repo.list(tx, { report: query.state, cursor: query.cursor }, PAGE + 1),
    );
    return page(rows, toAdmin);
  }

  openReports(): Promise<number> {
    return this.database.transaction((tx) => this.repo.countOpenReports(tx));
  }

  /** Hides a reported rating or keeps it; either can be changed later. */
  async decide(id: string, input: z.output<typeof decideReviewSchema>): Promise<AdminReview> {
    const { answer, workspaceId } = await this.database.transaction(async (tx) => {
      const before = await this.locked(tx, id, input.version);
      if (!before.reportState) throw new AppError('REVIEW_NOT_FOUND', HttpStatus.NOT_FOUND);
      // The audit row belongs to the teacher's workspace.
      await setWorkspaceScope(tx, before.workspaceId);
      await this.repo.update(tx, id, {
        reportState: input.hide ? 'UPHELD' : 'DISMISSED',
        hiddenReason: input.hide ? input.reason : null,
        decidedAt: new Date(),
        decidedByUserId: currentUserId(),
      });
      await this.audit.record(tx, {
        action: input.hide ? 'review.hide' : 'review.keep',
        entityType: 'course_review',
        entityId: id,
        before: { report: before.reportState, stars: before.stars, comment: before.comment },
        after: { reason: input.hide ? input.reason : null },
      });
      return { answer: toAdmin(await this.one(tx, id)), workspaceId: before.workspaceId };
    });
    await this.cache.forget(workspaceId);
    return answer;
  }

  private async locked(tx: Tx, id: string, version: number): Promise<CourseReviewRow> {
    const row = await this.repo.lock(tx, id);
    if (!row) throw new AppError('REVIEW_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (row.version !== version) throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT);
    return row;
  }

  private async one(tx: Tx, id: string): Promise<ReviewListed> {
    return (await this.repo.list(tx, { id }, 1))[0];
  }
}

function page<T extends { id: string }>(
  rows: ReviewListed[],
  map: (row: ReviewListed) => T,
): Page<T> {
  const data = rows.slice(0, PAGE).map(map);
  return { data, nextCursor: rows.length > PAGE ? data.at(-1)!.id : null };
}

function toTeam({ review: r, fullName, courseTitle }: ReviewListed): TeamReview {
  return {
    id: r.id,
    version: r.version,
    course: { id: r.courseId, title: courseTitle },
    // The same short name everyone sees, so students rate freely.
    name: reviewerName(fullName),
    stars: r.stars,
    comment: r.comment,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    reply: r.reply,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    report: r.reportState
      ? { state: r.reportState, reason: r.reportReason!, note: r.reportNote }
      : null,
    hiddenReason: r.hiddenReason,
  };
}

function toAdmin(row: ReviewListed): AdminReview {
  return {
    ...toTeam(row),
    fullName: row.fullName,
    workspace: row.workspace,
    reportedAt: row.review.reportedAt!.toISOString(),
  };
}
