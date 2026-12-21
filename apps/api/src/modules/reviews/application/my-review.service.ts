import { HttpStatus, Injectable } from '@nestjs/common';
import { isLessonReleased, lessonsToRate, type MyRating, type saveReviewSchema } from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { PublicPageCache } from '../../public-page/application/public-page.cache.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { ReviewRepository } from '../infrastructure/review.repository.js';

const WRITES: RateLimit = { name: 'review-write-user', limit: 20, windowSeconds: 3600 };

interface Scope {
  workspaceId: string;
  userId: string;
}

/**
 * A student's own rating of a course (D80, M2.4c): after holding it and finishing part of it. It
 * stays, and can be changed or deleted, after their access ends; the teacher cannot stop it.
 */
@Injectable()
export class MyReviewService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReviewRepository,
    private readonly holdings: AccessLookup,
    private readonly access: WorkspaceAccessService,
    private readonly limiter: RateLimiter,
    private readonly cache: PublicPageCache,
  ) {}

  async mine(slug: string, courseId: string): Promise<MyRating> {
    const scope = await this.scope(slug);
    const team = await this.onTeam(scope);
    return this.inScope(scope, (tx) => this.standing(tx, scope, courseId, team));
  }

  async save(
    slug: string,
    courseId: string,
    input: z.output<typeof saveReviewSchema>,
  ): Promise<MyRating> {
    const scope = await this.scope(slug);
    await this.limiter.hit(WRITES, scope.userId);
    const team = await this.onTeam(scope);
    const saved = await this.inScope(scope, async (tx) => {
      const before = await this.repo.own(tx, courseId, scope.userId, true);
      if (before?.hiddenReason) throw new AppError('REVIEW_HIDDEN', HttpStatus.CONFLICT);
      const { held, done, needed } = await this.standing(tx, scope, courseId, team);
      // Having rated once is enough to change it: access may have ended, lessons may be added.
      if (!before && !(held && needed > 0 && done >= needed)) {
        throw new AppError('REVIEW_NOT_ALLOWED', HttpStatus.FORBIDDEN);
      }
      await this.repo.save(tx, {
        workspaceId: scope.workspaceId,
        courseId,
        studentUserId: scope.userId,
        ...input,
      });
      // Another text may be reported again after the last report was turned down.
      if (before?.reportState === 'DISMISSED' && before.comment !== input.comment) {
        await this.repo.update(tx, before.id, {
          reportState: null,
          reportReason: null,
          reportNote: null,
          reportedAt: null,
          reportedByUserId: null,
          decidedAt: null,
          decidedByUserId: null,
        });
      }
      return this.standing(tx, scope, courseId, team);
    });
    await this.cache.forget(scope.workspaceId);
    return saved;
  }

  async remove(slug: string, courseId: string): Promise<void> {
    const scope = await this.scope(slug);
    await this.limiter.hit(WRITES, scope.userId);
    await this.inScope(scope, async (tx) => {
      const review = await this.repo.own(tx, courseId, scope.userId, true);
      if (!review) throw new AppError('REVIEW_NOT_FOUND', HttpStatus.NOT_FOUND);
      // Or deleting and writing it again would undo the decision.
      if (review.hiddenReason) throw new AppError('REVIEW_HIDDEN', HttpStatus.CONFLICT);
      await this.repo.remove(tx, review.id);
    });
    await this.cache.forget(scope.workspaceId);
  }

  private async standing(tx: Tx, scope: Scope, courseId: string, team: boolean): Promise<MyRating> {
    const found = await this.repo.course(tx, courseId, scope.userId);
    if (!found) throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
    const held =
      !team && (await this.holdings.everHeld(tx, scope.userId, { kind: 'COURSE', id: courseId }));
    const review = await this.repo.own(tx, courseId, scope.userId);
    const open = found.lessons.filter((l) => isLessonReleased(found.course, l)).length;
    return {
      held,
      // Finished lessons count even when the teacher hid them since.
      done: found.done,
      needed: lessonsToRate(open),
      review: review
        ? {
            stars: review.stars,
            comment: review.comment,
            updatedAt: review.updatedAt.toISOString(),
            reply: review.reply,
            hiddenReason: review.hiddenReason,
          }
        : null,
    };
  }

  /** The teacher's own team does not rate, whatever it holds. */
  private async onTeam(scope: Scope): Promise<boolean> {
    return !!(await this.access.resolve(scope.workspaceId, scope.userId));
  }

  private async scope(slug: string): Promise<Scope> {
    const userId = currentUserId();
    const workspace = await this.database.transaction(
      (tx) => this.repo.activeWorkspace(tx, slug),
      {},
    );
    if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    return { workspaceId: workspace.id, userId };
  }

  private inScope<T>(scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, scope);
  }
}
