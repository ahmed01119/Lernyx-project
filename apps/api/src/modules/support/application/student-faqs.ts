import { HttpStatus, Injectable } from '@nestjs/common';
import { isLessonReleased, type StudentFaq, type StudentFaqQuery } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AttemptsService } from '../../assessment/application/attempts.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { isOpenPlace } from '../domain/faq.js';
import { FaqRepository } from '../infrastructure/faq.repository.js';

const missing = () => new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * Published common questions where a student stands (M10.1): on the course, on one lesson, or
 * beside their result. Answers are part of what is paid for, so a course's need the course. Those
 * of an exam show only with a result whose right answers show.
 */
@Injectable()
export class StudentFaqs {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FaqRepository,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly attempts: AttemptsService,
    private readonly access: WorkspaceAccessService,
  ) {}

  async list(slug: string, query: StudentFaqQuery): Promise<StudentFaq[]> {
    const userId = currentUserId();
    const workspace = await this.database.transaction((tx) => this.items.workspace(tx, slug), {});
    if (!workspace) throw missing();
    const staff = !!(await this.access.resolve(workspace.id, userId));
    // Read as the student sees it, with its own checks.
    const result = query.attemptId ? await this.attempts.result(slug, query.attemptId) : null;
    return this.database.transaction(
      async (tx) => {
        const place = result
          ? await this.besideResult(tx, result)
          : await this.inCourse(tx, workspace.id, userId, staff, query);
        const rows = await this.repo.published(
          tx,
          workspace.id,
          place.courseId,
          place.items.map((i) => i.id),
        );
        const titles = new Map(place.items.map((i) => [i.id, i.title]));
        return rows
          .map((r) => ({
            id: r.id,
            question: r.question,
            answer: r.answer,
            item: r.lessonId ? { id: r.lessonId, title: titles.get(r.lessonId) ?? '' } : null,
          }))
          .sort((a, b) => order(a, place.items) - order(b, place.items));
      },
      { workspaceId: workspace.id, userId },
    );
  }

  private async besideResult(
    tx: Tx,
    result: Awaited<ReturnType<AttemptsService['result']>>,
  ): Promise<{ courseId: string; items: { id: string; title: string }[] }> {
    const item = (await this.items.examTitles(tx, [result.examId])).get(result.examId);
    if (!item) throw missing();
    return {
      courseId: item.courseId,
      items: result.revealed ? [{ id: result.examId, title: item.title }] : [],
    };
  }

  private async inCourse(
    tx: Tx,
    workspaceId: string,
    userId: string,
    staff: boolean,
    query: StudentFaqQuery,
  ): Promise<{ courseId: string; items: { id: string; title: string }[] }> {
    const lesson = query.lessonId ? await this.items.lesson(tx, query.lessonId) : undefined;
    const courseId = lesson?.course.id ?? query.courseId;
    const found = courseId ? await this.items.courseItems(tx, courseId) : undefined;
    if (!found || found.course.workspaceId !== workspaceId) throw missing();
    const { course, items } = found;
    const open = items.filter((i) => isOpenPlace({ kind: i.kind as 'LESSON' }));
    const released = open.filter((i) => staff || isLessonReleased(course, i));
    const holds =
      staff || !!(await this.holdings.holding(tx, userId, { kind: 'COURSE', id: course.id }));
    if (!lesson) {
      if (!holds) throw missing();
      return { courseId: course.id, items: released };
    }
    const here = released.find((i) => i.id === lesson.item.id);
    if (!here || !(holds || here.isFreePreview)) throw missing();
    return { courseId: course.id, items: [here] };
  }
}

/** The whole course's first, then by the order of its items. */
const order = (faq: StudentFaq, items: { id: string }[]) =>
  faq.item ? items.findIndex((i) => i.id === faq.item!.id) + 1 : 0;
