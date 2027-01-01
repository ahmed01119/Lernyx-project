import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  academicYearSchema,
  gradeSubjectsSchema,
  studentGradeSchema,
  TAXONOMY_KINDS,
  taxonomyItemCreateSchema,
  taxonomyItemUpdateSchema,
  type StudentProfile,
  type TaxonomyKind,
  type TaxonomyTree,
} from '@edu/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import { TaxonomyService } from '../application/taxonomy.service.js';

const idSchema = z.uuid('INVALID');
const kindSchema = z.enum(TAXONOMY_KINDS, 'INVALID');

/** Public taxonomy for the apps (sign-up grade picker, course forms). */
@Controller('taxonomy')
export class TaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  /** Cached; answers 304 when the client's `If-None-Match` is current (section 11). */
  @Get()
  @Public()
  async tree(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ data: TaxonomyTree } | undefined> {
    const { tree, etag } = await this.taxonomy.publicTree();
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=300');
    if (req.header('if-none-match') === etag) {
      res.status(HttpStatus.NOT_MODIFIED);
      return undefined;
    }
    return { data: tree };
  }
}

/** The signed-in student's study details. */
@Controller('me/student-profile')
export class StudentProfileController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get()
  async get(): Promise<{ data: StudentProfile }> {
    return { data: await this.taxonomy.studentProfile(requestContext.get()!.userId!) };
  }

  @Patch()
  async setGrade(
    @Body({ schema: studentGradeSchema }) body: z.output<typeof studentGradeSchema>,
  ): Promise<{ data: StudentProfile }> {
    return {
      data: await this.taxonomy.setStudentGrade(requestContext.get()!.userId!, body.gradeLevelId),
    };
  }
}

/** Super Admin: manage the taxonomy (R7). Items are deactivated, never deleted. */
@Controller('admin/taxonomy')
@AdminRoute()
export class AdminTaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get()
  async tree(): Promise<{ data: TaxonomyTree }> {
    return { data: await this.taxonomy.adminTree() };
  }

  @Post('academic-years')
  @HttpCode(HttpStatus.NO_CONTENT)
  async createAcademicYear(
    @Body({ schema: academicYearSchema }) body: z.output<typeof academicYearSchema>,
  ): Promise<void> {
    await this.taxonomy.createAcademicYear(body);
  }

  @Post('academic-years/:id/current')
  @HttpCode(HttpStatus.NO_CONTENT)
  async setCurrentAcademicYear(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.taxonomy.setCurrentAcademicYear(id);
  }

  @Put('grades/:id/subjects')
  @HttpCode(HttpStatus.NO_CONTENT)
  async setGradeSubjects(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: gradeSubjectsSchema }) body: z.output<typeof gradeSubjectsSchema>,
  ): Promise<void> {
    await this.taxonomy.setGradeSubjects(id, body.subjectIds);
  }

  /** `kind`: systems, stages (parentId = system), grades (parentId = stage) or subjects. */
  @Post(':kind')
  async create(
    @Param('kind', { schema: kindSchema }) kind: TaxonomyKind,
    @Body({ schema: taxonomyItemCreateSchema }) body: z.output<typeof taxonomyItemCreateSchema>,
  ): Promise<{ data: { id: string } }> {
    return { data: { id: await this.taxonomy.create(kind, body) } };
  }

  @Patch(':kind/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async update(
    @Param('kind', { schema: kindSchema }) kind: TaxonomyKind,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: taxonomyItemUpdateSchema }) body: z.output<typeof taxonomyItemUpdateSchema>,
  ): Promise<void> {
    await this.taxonomy.update(kind, id, body);
  }
}
