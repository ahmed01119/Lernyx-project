import { Body, Controller, Get, Patch, Post, Query } from '@nestjs/common';
import {
  OWNER_ONLY_PERMISSIONS,
  PERMISSION_GROUPS,
  PRESET_ROLES,
  slugQuerySchema,
  teacherApplicationSchema,
  type PermissionCatalog,
  type SlugAvailability,
  type TeacherApplication,
} from '@edu/shared';
import type { z } from 'zod';
import { currentUserId } from '../application/acting-member.js';
import { TeacherApplicationService } from '../application/teacher-application.service.js';

/** A teacher's own application for a workspace (D65). Signed-in user, no workspace header. */
@Controller()
export class TeacherApplicationController {
  constructor(private readonly applications: TeacherApplicationService) {}

  @Post('teacher-application')
  async submit(
    @Body({ schema: teacherApplicationSchema }) body: z.output<typeof teacherApplicationSchema>,
  ): Promise<{ data: TeacherApplication }> {
    return { data: await this.applications.submit(currentUserId(), body) };
  }

  @Get('teacher-application')
  async mine(): Promise<{ data: TeacherApplication | null }> {
    return { data: await this.applications.mine(currentUserId()) };
  }

  /** Edit while waiting, or fix and resubmit after a rejection. */
  @Patch('teacher-application')
  async update(
    @Body({ schema: teacherApplicationSchema }) body: z.output<typeof teacherApplicationSchema>,
  ): Promise<{ data: TeacherApplication }> {
    return { data: await this.applications.update(currentUserId(), body) };
  }

  @Get('workspaces/slug-availability')
  async slugAvailability(
    @Query({ schema: slugQuerySchema }) query: z.output<typeof slugQuerySchema>,
  ): Promise<{ data: SlugAvailability }> {
    return { data: await this.applications.slugAvailability(query.slug, currentUserId()) };
  }

  /** Permission catalog for the role editor. */
  @Get('permissions')
  catalog(): { data: PermissionCatalog } {
    return {
      data: { groups: PERMISSION_GROUPS, ownerOnly: OWNER_ONLY_PERMISSIONS, presets: PRESET_ROLES },
    };
  }
}
