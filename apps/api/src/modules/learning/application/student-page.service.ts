import { HttpStatus, Injectable } from '@nestjs/common';
import { STUDENT_NOTE_LIMITS, type StudentNote, type StudentPage } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, type ActingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import type { StudentNoteRow } from '../infrastructure/followup.schema.js';
import { StudentNoteRepository } from '../infrastructure/student-note.repository.js';

/**
 * The student's page (M4.4b, D94): who they are, what they hold and how far they got, and the
 * team's private notes. A student of this teacher is anyone given a course or book here. Runs in
 * the workspace route's scope; the controller checks `students.view`, and
 * `students.notes.manage` for writing notes.
 */
@Injectable()
export class StudentPageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessLookup,
    private readonly study: StudySignals,
    private readonly accounts: AccountDirectory,
    private readonly notes: StudentNoteRepository,
    private readonly team: WorkspaceTeam,
    private readonly audit: AuditLogWriter,
  ) {}

  async page(studentId: string): Promise<StudentPage> {
    return this.database.transaction(async (tx) => {
      const grants = await this.studentGrants(tx, studentId);
      // Also one whose account was erased: their marks and payments stay (M11.2).
      const who = (await this.accounts.findMany(tx, [studentId])).get(studentId);
      if (!who) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      const courses = grants.filter((g) => g.target.kind === 'COURSE');
      const progress = await this.study.progress(
        tx,
        studentId,
        courses.map((g) => g.target.id),
      );
      const last = await this.study.lastWatched(tx, [studentId]);
      return {
        student: { id: who.id, name: who.fullName, phone: who.phone, email: who.email },
        courses: courses.map((grant) => {
          const p = progress.get(grant.target.id);
          return {
            grant,
            lessons: p?.lessons ?? 0,
            finished: p?.finished ?? 0,
            lastWatchedAt: p?.lastAt?.toISOString() ?? null,
          };
        }),
        books: grants.filter((g) => g.target.kind === 'BOOK'),
        lastWatchedAt: last.get(studentId)?.toISOString() ?? null,
      };
    });
  }

  async listNotes(studentId: string): Promise<StudentNote[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      await this.studentGrants(tx, studentId);
      return this.views(tx, await this.notes.list(tx, workspaceId, studentId));
    });
  }

  async addNote(studentId: string, body: string): Promise<StudentNote> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      await this.studentGrants(tx, studentId);
      await this.notes.lock(tx, member.workspaceId, studentId);
      if (
        (await this.notes.count(tx, member.workspaceId, studentId)) >=
        STUDENT_NOTE_LIMITS.perStudent
      ) {
        throw new AppError('STUDENT_NOTE_LIMIT', HttpStatus.CONFLICT, {
          extensions: { limit: STUDENT_NOTE_LIMITS.perStudent },
        });
      }
      const row = await this.notes.insert(tx, {
        workspaceId: member.workspaceId,
        studentUserId: studentId,
        authorUserId: member.userId,
        body,
      });
      await this.record(tx, 'students.note.add', studentId);
      return (await this.views(tx, [row]))[0];
    });
  }

  /** Changes the words: their author only. */
  async editNote(studentId: string, noteId: string, body: string): Promise<StudentNote> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const note = await this.found(tx, member, studentId, noteId);
      if (note.authorUserId !== member.userId) {
        throw new AppError('STUDENT_NOTE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const row = await this.notes.update(tx, note.id, { body, edited: true });
      await this.record(tx, 'students.note.edit', studentId);
      return (await this.views(tx, [row]))[0];
    });
  }

  /** Pins a note on top, or takes it down: anyone who writes notes. */
  async pinNote(studentId: string, noteId: string, pinned: boolean): Promise<StudentNote> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const note = await this.found(tx, member, studentId, noteId);
      const row = await this.notes.update(tx, note.id, { pinned });
      return (await this.views(tx, [row]))[0];
    });
  }

  /** Deletes a note: its author, or the teacher. */
  async deleteNote(studentId: string, noteId: string): Promise<void> {
    const member = actingMember();
    await this.database.transaction(async (tx) => {
      const note = await this.found(tx, member, studentId, noteId);
      if (note.authorUserId !== member.userId && !(await this.isOwner(tx, member))) {
        throw new AppError('STUDENT_NOTE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.notes.remove(tx, note.id);
      await this.record(tx, 'students.note.delete', studentId);
    });
  }

  // Helpers

  /** The student's grants here; 404 for someone never given anything by this teacher. */
  private async studentGrants(tx: Tx, studentId: string) {
    const grants = await this.access.studentGrants(tx, studentId);
    if (grants.length === 0) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return grants;
  }

  private async found(
    tx: Tx,
    member: ActingMember,
    studentId: string,
    noteId: string,
  ): Promise<StudentNoteRow> {
    const note = await this.notes.find(tx, member.workspaceId, studentId, noteId);
    if (!note) throw new AppError('STUDENT_NOTE_NOT_FOUND', HttpStatus.NOT_FOUND);
    return note;
  }

  private async isOwner(tx: Tx, member: ActingMember): Promise<boolean> {
    const holders = await this.team.holders(tx, 'students.notes.manage');
    return holders.some((h) => h.userId === member.userId && h.isOwner);
  }

  private async views(tx: Tx, rows: StudentNoteRow[]): Promise<StudentNote[]> {
    const names = await this.accounts.findMany(
      tx,
      rows.map((r) => r.authorUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      body: r.body,
      pinned: r.pinned,
      author: { id: r.authorUserId, name: names.get(r.authorUserId)?.fullName ?? '' },
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
    }));
  }

  private record(tx: Tx, action: string, studentId: string): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'student', entityId: studentId });
  }
}
