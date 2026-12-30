import { HttpStatus, Injectable } from '@nestjs/common';
import { addDays, cairoToday, type ChildWeek, isSummaryWeek } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { FamilyService } from './family.service.js';
import { WeekSummary } from './week-summary.js';

/**
 * A child's week for their parent (M6.2, D107), worked out when it is opened, so a mark given
 * later shows too. Read in the child's own scope, like the child's page.
 */
@Injectable()
export class ChildWeekService {
  constructor(
    private readonly family: FamilyService,
    private readonly summary: WeekSummary,
  ) {}

  async week(studentId: string, from: string): Promise<ChildWeek> {
    const child = await this.family.child(studentId);
    const today = cairoToday();
    if (!isSummaryWeek(from, today)) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const beside = (days: number) => {
      const start = addDays(from, days);
      return isSummaryWeek(start, today) ? start : null;
    };
    return {
      child,
      from,
      to: addDays(from, 6),
      previous: beside(-7),
      next: beside(7),
      ...(await this.summary.of(child.id, from)),
    };
  }
}
