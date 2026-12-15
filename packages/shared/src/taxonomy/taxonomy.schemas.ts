import { z } from 'zod';

// Academic taxonomy contracts (M0.5, D11, R7).

export const TAXONOMY_KINDS = ['systems', 'stages', 'grades', 'subjects'] as const;
export type TaxonomyKind = (typeof TAXONOMY_KINDS)[number];

export const taxonomyItemCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{0,39}$/, 'INVALID'),
  nameAr: z.string().trim().min(1, 'REQUIRED').max(80, 'TOO_LONG'),
  nameEn: z.string().trim().min(1, 'REQUIRED').max(80, 'TOO_LONG'),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  // System of a stage, stage of a grade; not used for systems and subjects.
  parentId: z.uuid('INVALID').optional(),
});

export const taxonomyItemUpdateSchema = z.object({
  nameAr: z.string().trim().min(1, 'REQUIRED').max(80, 'TOO_LONG').optional(),
  nameEn: z.string().trim().min(1, 'REQUIRED').max(80, 'TOO_LONG').optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  // Deactivated items disappear from the apps but stay valid for existing data.
  isActive: z.boolean().optional(),
});

export const gradeSubjectsSchema = z.object({
  subjectIds: z
    .array(z.uuid('INVALID'))
    .max(100)
    .transform((ids) => [...new Set(ids)]),
});

const isoDate = z.iso.date('INVALID');

export const academicYearSchema = z
  .object({
    label: z
      .string()
      .trim()
      .regex(/^\d{4}\/\d{4}$/, 'INVALID'),
    startsOn: isoDate,
    endsOn: isoDate,
    isCurrent: z.boolean().default(false),
  })
  .refine((y) => y.startsOn < y.endsOn, { path: ['endsOn'], message: 'INVALID' });

export const studentGradeSchema = z.object({ gradeLevelId: z.uuid('INVALID') });

export interface TaxonomyItem {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
}

export interface TaxonomyGrade extends TaxonomyItem {
  subjectIds: string[];
}

export interface TaxonomyStage extends TaxonomyItem {
  grades: TaxonomyGrade[];
}

export interface TaxonomySystem extends TaxonomyItem {
  stages: TaxonomyStage[];
}

export interface AcademicYear {
  id: string;
  label: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
}

/** The whole taxonomy: small, cached, sent in one response. */
export interface TaxonomyTree {
  systems: TaxonomySystem[];
  subjects: TaxonomyItem[];
  academicYears: AcademicYear[];
}

export interface StudentProfile {
  gradeLevelId: string | null;
}
