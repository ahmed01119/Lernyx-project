import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import type { TaxonomyKind } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import {
  academicYears,
  educationStages,
  educationSystems,
  gradeLevels,
  gradeSubjects,
  subjects,
  type AcademicYearRow,
} from './taxonomy.schema.js';

const TABLES = {
  systems: educationSystems,
  stages: educationStages,
  grades: gradeLevels,
  subjects,
} as const;

interface ItemData {
  code: string;
  nameAr: string;
  nameEn: string;
  sortOrder: number;
}

/** Taxonomy data access. Platform data: no row-level security; writes come from admin routes. */
@Injectable()
export class TaxonomyRepository {
  async all(tx: Tx) {
    const order = (t: (typeof TABLES)[TaxonomyKind]) => [asc(t.sortOrder), asc(t.id)];
    return {
      systems: await tx
        .select()
        .from(educationSystems)
        .orderBy(...order(educationSystems)),
      stages: await tx
        .select()
        .from(educationStages)
        .orderBy(...order(educationStages)),
      grades: await tx
        .select()
        .from(gradeLevels)
        .orderBy(...order(gradeLevels)),
      subjects: await tx
        .select()
        .from(subjects)
        .orderBy(...order(subjects)),
      gradeSubjects: await tx.select().from(gradeSubjects),
      academicYears: await tx.select().from(academicYears).orderBy(asc(academicYears.startsOn)),
    };
  }

  async exists(tx: Tx, kind: TaxonomyKind, id: string): Promise<boolean> {
    const table = TABLES[kind];
    const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.id, id));
    return row !== undefined;
  }

  /** The codes of a grade's system and stage, which never change. */
  async stageOfGrade(
    tx: Tx,
    gradeLevelId: string,
  ): Promise<{ system: string; stage: string } | undefined> {
    const [row] = await tx
      .select({ system: educationSystems.code, stage: educationStages.code })
      .from(gradeLevels)
      .innerJoin(educationStages, eq(educationStages.id, gradeLevels.stageId))
      .innerJoin(educationSystems, eq(educationSystems.id, educationStages.systemId))
      .where(eq(gradeLevels.id, gradeLevelId));
    return row;
  }

  async insert(tx: Tx, kind: TaxonomyKind, data: ItemData, parentId?: string): Promise<string> {
    const [row] =
      kind === 'stages'
        ? await tx
            .insert(educationStages)
            .values({ ...data, systemId: parentId! })
            .returning({ id: educationStages.id })
        : kind === 'grades'
          ? await tx
              .insert(gradeLevels)
              .values({ ...data, stageId: parentId! })
              .returning({ id: gradeLevels.id })
          : await tx.insert(TABLES[kind]).values(data).returning({ id: TABLES[kind].id });
    return row.id;
  }

  async update(
    tx: Tx,
    kind: TaxonomyKind,
    id: string,
    data: Partial<Pick<ItemData, 'nameAr' | 'nameEn' | 'sortOrder'> & { isActive: boolean }>,
  ): Promise<boolean> {
    const table = TABLES[kind];
    const rows = await tx
      .update(table)
      .set(data)
      .where(eq(table.id, id))
      .returning({ id: table.id });
    return rows.length > 0;
  }

  async replaceGradeSubjects(tx: Tx, gradeLevelId: string, subjectIds: string[]): Promise<void> {
    await tx.delete(gradeSubjects).where(eq(gradeSubjects.gradeLevelId, gradeLevelId));
    if (subjectIds.length === 0) return;
    await tx
      .insert(gradeSubjects)
      .values(subjectIds.map((subjectId) => ({ gradeLevelId, subjectId })));
  }

  async insertAcademicYear(
    tx: Tx,
    data: Pick<AcademicYearRow, 'label' | 'startsOn' | 'endsOn' | 'isCurrent'>,
  ): Promise<void> {
    // Only one current year: the new one takes over.
    if (data.isCurrent) {
      await tx
        .update(academicYears)
        .set({ isCurrent: false })
        .where(sql`true`);
    }
    await tx.insert(academicYears).values(data);
  }

  /** Makes one year the current one; false when it does not exist. */
  async setCurrentAcademicYear(tx: Tx, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: academicYears.id })
      .from(academicYears)
      .where(eq(academicYears.id, id));
    if (!row) return false;
    // Clear first: the partial unique index allows one current year at a time.
    await tx
      .update(academicYears)
      .set({ isCurrent: false })
      .where(sql`true`);
    await tx.update(academicYears).set({ isCurrent: true }).where(eq(academicYears.id, id));
    return true;
  }

  async isActiveGrade(tx: Tx, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ active: gradeLevels.isActive })
      .from(gradeLevels)
      .where(eq(gradeLevels.id, id));
    return row?.active === true;
  }

  /** The academic year marked current (M5.3: a new group belongs to it). */
  async currentAcademicYearId(tx: Tx): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: academicYears.id })
      .from(academicYears)
      .where(eq(academicYears.isCurrent, true));
    return row?.id;
  }

  async isActiveSubject(tx: Tx, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ active: subjects.isActive })
      .from(subjects)
      .where(eq(subjects.id, id));
    return row?.active === true;
  }

  /** Names a grade, with its system, and a subject, for a reader outside the platform. */
  async describe(
    tx: Tx,
    gradeLevelId: string,
    subjectId: string,
  ): Promise<{ system: string; grade: string; subject: string } | undefined> {
    const both = (ar: string, en: string) => `${en} (${ar})`;
    const [grade] = await tx
      .select({ grade: gradeLevels, system: educationSystems })
      .from(gradeLevels)
      .innerJoin(educationStages, eq(educationStages.id, gradeLevels.stageId))
      .innerJoin(educationSystems, eq(educationSystems.id, educationStages.systemId))
      .where(eq(gradeLevels.id, gradeLevelId));
    const [subject] = await tx.select().from(subjects).where(eq(subjects.id, subjectId));
    return (
      grade &&
      subject && {
        system: both(grade.system.nameAr, grade.system.nameEn),
        grade: both(grade.grade.nameAr, grade.grade.nameEn),
        subject: both(subject.nameAr, subject.nameEn),
      }
    );
  }

  /**
   * Whether a grade studies a subject. A grade whose subject list the Super Admin has not filled
   * in yet accepts every subject.
   */
  async gradeStudies(tx: Tx, gradeLevelId: string, subjectId: string): Promise<boolean> {
    const rows = await tx
      .select({ subjectId: gradeSubjects.subjectId })
      .from(gradeSubjects)
      .where(eq(gradeSubjects.gradeLevelId, gradeLevelId));
    return rows.length === 0 || rows.some((r) => r.subjectId === subjectId);
  }
}
