import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  academicYearSchema,
  StudentProfile,
  TaxonomyItem,
  TaxonomyKind,
  TaxonomyTree,
  taxonomyItemCreateSchema,
  taxonomyItemUpdateSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { RedisService } from '../../../redis/redis.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { TaxonomyRepository } from '../infrastructure/taxonomy.repository.js';

const CACHE_KEY = 'taxonomy:tree:v1';
const CACHE_SECONDS = 24 * 60 * 60;
const PARENT_KIND: Partial<Record<TaxonomyKind, TaxonomyKind>> = {
  stages: 'systems',
  grades: 'stages',
};

/**
 * Academic taxonomy (D11, R7). The public tree is cached in Redis and served with an ETag;
 * every admin change drops the cache (section 11: long TTL, invalidated on edit).
 */
@Injectable()
export class TaxonomyService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TaxonomyRepository,
    private readonly redis: RedisService,
    private readonly audit: AuditLogWriter,
    private readonly accounts: AccountDirectory,
  ) {}

  /** Active items only, for the apps. */
  async publicTree(): Promise<{ tree: TaxonomyTree; etag: string }> {
    const cached = await this.redis.client.get(CACHE_KEY).catch(() => null);
    if (cached) return JSON.parse(cached) as { tree: TaxonomyTree; etag: string };
    const tree = await this.tree(false);
    const result = {
      tree,
      etag: `"${createHash('sha1').update(JSON.stringify(tree)).digest('base64url')}"`,
    };
    await this.redis.client
      .set(CACHE_KEY, JSON.stringify(result), 'EX', CACHE_SECONDS)
      .catch(() => undefined);
    return result;
  }

  /** Everything, including deactivated items, for the Super Admin. */
  adminTree(): Promise<TaxonomyTree> {
    return this.tree(true);
  }

  async create(
    kind: TaxonomyKind,
    input: z.output<typeof taxonomyItemCreateSchema>,
  ): Promise<string> {
    const parentKind = PARENT_KIND[kind];
    return this.change(async (tx) => {
      if (
        parentKind &&
        (!input.parentId || !(await this.repo.exists(tx, parentKind, input.parentId)))
      ) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'parentId', code: input.parentId ? 'INVALID' : 'REQUIRED' }],
        });
      }
      const { parentId, ...data } = input;
      const id = await this.repo.insert(tx, kind, data, parentKind ? parentId : undefined);
      await this.audit.record(tx, {
        action: `taxonomy.${kind}.create`,
        entityType: `taxonomy_${kind}`,
        entityId: id,
        after: input,
      });
      return id;
    });
  }

  async update(
    kind: TaxonomyKind,
    id: string,
    input: z.output<typeof taxonomyItemUpdateSchema>,
  ): Promise<void> {
    await this.change(async (tx) => {
      if (!(await this.repo.update(tx, kind, id, input))) {
        throw new AppError('TAXONOMY_ITEM_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.audit.record(tx, {
        action: `taxonomy.${kind}.update`,
        entityType: `taxonomy_${kind}`,
        entityId: id,
        after: input,
      });
    });
  }

  async setGradeSubjects(gradeId: string, subjectIds: string[]): Promise<void> {
    await this.change(async (tx) => {
      if (!(await this.repo.exists(tx, 'grades', gradeId))) {
        throw new AppError('TAXONOMY_ITEM_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      for (const subjectId of subjectIds) {
        if (!(await this.repo.exists(tx, 'subjects', subjectId))) {
          throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
            errors: [{ field: 'subjectIds', code: 'INVALID' }],
          });
        }
      }
      await this.repo.replaceGradeSubjects(tx, gradeId, subjectIds);
      await this.audit.record(tx, {
        action: 'taxonomy.grade_subjects.update',
        entityType: 'taxonomy_grades',
        entityId: gradeId,
        after: { subjectIds },
      });
    });
  }

  async createAcademicYear(input: z.output<typeof academicYearSchema>): Promise<void> {
    await this.change(async (tx) => {
      await this.repo.insertAcademicYear(tx, input);
      await this.audit.record(tx, {
        action: 'taxonomy.academic_year.create',
        entityType: 'academic_year',
        after: input,
      });
    });
  }

  /** A new school year starts: courses and reports default to it. */
  async setCurrentAcademicYear(id: string): Promise<void> {
    await this.change(async (tx) => {
      if (!(await this.repo.setCurrentAcademicYear(tx, id))) {
        throw new AppError('TAXONOMY_ITEM_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.audit.record(tx, {
        action: 'taxonomy.academic_year.set_current',
        entityType: 'academic_year',
        entityId: id,
        after: { isCurrent: true },
      });
    });
  }

  // ---- The student's own grade (D63: chosen after sign-up) ----

  async studentProfile(userId: string): Promise<StudentProfile> {
    return this.database.transaction(async (tx) => {
      const gradeLevelId = await this.accounts.studentGrade(tx, userId);
      if (gradeLevelId === undefined) throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
      return { gradeLevelId };
    });
  }

  async setStudentGrade(userId: string, gradeLevelId: string): Promise<StudentProfile> {
    return this.database.transaction(async (tx) => {
      if (!(await this.repo.isActiveGrade(tx, gradeLevelId))) {
        throw new AppError('GRADE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      // Only accounts with a student profile have a grade (teachers and assistants do not).
      if (!(await this.accounts.setStudentGrade(tx, userId, gradeLevelId))) {
        throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
      }
      return { gradeLevelId };
    });
  }

  /** Runs an admin change, maps duplicate codes to a field error, and drops the cache. */
  private async change<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      const result = await this.database.transaction(fn);
      await this.redis.client.del(CACHE_KEY).catch(() => undefined);
      return result;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'code', code: 'TAKEN' }],
        });
      }
      throw error;
    }
  }

  private async tree(includeInactive: boolean): Promise<TaxonomyTree> {
    const all = await this.database.transaction((tx) => this.repo.all(tx));
    const keep = <T extends { isActive: boolean }>(rows: T[]) =>
      includeInactive ? rows : rows.filter((r) => r.isActive);
    const item = (r: TaxonomyItem): TaxonomyItem => ({
      id: r.id,
      code: r.code,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      sortOrder: r.sortOrder,
      isActive: r.isActive,
    });
    return {
      systems: keep(all.systems).map((system) => ({
        ...item(system),
        stages: keep(all.stages.filter((s) => s.systemId === system.id)).map((stage) => ({
          ...item(stage),
          grades: keep(all.grades.filter((g) => g.stageId === stage.id)).map((grade) => ({
            ...item(grade),
            subjectIds: all.gradeSubjects
              .filter((gs) => gs.gradeLevelId === grade.id)
              .map((gs) => gs.subjectId),
          })),
        })),
      })),
      subjects: keep(all.subjects).map(item),
      academicYears: all.academicYears.map((y) => ({
        id: y.id,
        label: y.label,
        startsOn: y.startsOn,
        endsOn: y.endsOn,
        isCurrent: y.isCurrent,
      })),
    };
  }
}
