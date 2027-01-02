import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  assignments,
  attemptAnswers,
  examAttempts,
  handIns,
} from '../../assessment/infrastructure/exam.schema.js';
import {
  assistantConversations,
  assistantQuestions,
} from '../../assistant/infrastructure/assistant.schema.js';
import {
  accessGrants,
  bundles,
  paymentRequests,
} from '../../commerce/infrastructure/commerce.schema.js';
import {
  attendanceRecords,
  centerStudents,
  groupEnrollments,
  groupSessions,
  studyGroups,
} from '../../centers/infrastructure/centers.schema.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses, lessons } from '../../content/infrastructure/content.schema.js';
import { lessonProgress } from '../../content/infrastructure/learning.schema.js';
import { studentGuardians } from '../../family/infrastructure/family.schema.js';
import {
  studentProfiles,
  userConsents,
  userDevices,
  users,
} from '../../identity/infrastructure/identity.schema.js';
import { courseReviews } from '../../reviews/infrastructure/review.schema.js';
import { ticketMessages, tickets } from '../../support/infrastructure/support.schema.js';
import { gradeLevels } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import {
  workspaceMembers,
  workspaces,
  workspaceStudents,
} from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * Everything "download my data" gives (M12.5, D126). It runs in the platform's scope, since a
 * person's records lie with every teacher they study with: **every query here names the person**.
 * Never the team's internal notes, other people's names, or a mark the student may not see yet. A
 * module that starts keeping something of a person adds it here, as it does to `PersonalDataHolder`.
 */
@Injectable()
export class MyDataRepository {
  async of(tx: Tx, userId: string) {
    const [profile] = await tx
      .select({
        fullName: users.fullName,
        phone: users.phone,
        email: users.email,
        locale: users.preferredLocale,
        createdAt: users.createdAt,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
      })
      .from(users)
      .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .leftJoin(gradeLevels, eq(gradeLevels.id, studentProfiles.gradeLevelId))
      .where(eq(users.id, userId));
    if (!profile) return null;

    const consents = await tx
      .select({
        document: userConsents.document,
        version: userConsents.version,
        at: userConsents.acceptedAt,
      })
      .from(userConsents)
      .where(eq(userConsents.userId, userId))
      .orderBy(asc(userConsents.acceptedAt));
    const devices = await tx
      .select({
        label: userDevices.label,
        addedAt: userDevices.createdAt,
        lastSeenAt: userDevices.lastSeenAt,
        removedAt: userDevices.removedAt,
      })
      .from(userDevices)
      .where(eq(userDevices.userId, userId))
      .orderBy(asc(userDevices.createdAt));
    const family = await tx
      .select({
        asParent: sql<boolean>`${studentGuardians.guardianUserId} = ${userId}`,
        from: studentGuardians.createdAt,
        endedAt: studentGuardians.endedAt,
      })
      .from(studentGuardians)
      .where(
        or(eq(studentGuardians.studentUserId, userId), eq(studentGuardians.guardianUserId, userId)),
      )
      .orderBy(asc(studentGuardians.createdAt));
    const teams = await tx
      .select({
        workspace: workspaces.name,
        owner: workspaceMembers.isOwner,
        from: workspaceMembers.createdAt,
        removedAt: workspaceMembers.removedAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(asc(workspaceMembers.createdAt));
    const teachers = await tx
      .select({
        workspace: workspaces.name,
        from: workspaceStudents.joinedAt,
        removedAt: workspaceStudents.removedAt,
      })
      .from(workspaceStudents)
      .innerJoin(workspaces, eq(workspaces.id, workspaceStudents.workspaceId))
      .where(eq(workspaceStudents.studentUserId, userId))
      .orderBy(asc(workspaceStudents.joinedAt));

    // Centers (M5.6c): the student's number, places in groups and attendance; never the card's
    // code, which works like a key at the door.
    const centers = await tx
      .select({
        workspace: workspaces.name,
        number: centerStudents.studentNumber,
        from: centerStudents.createdAt,
      })
      .from(centerStudents)
      .innerJoin(workspaces, eq(workspaces.id, centerStudents.workspaceId))
      .where(eq(centerStudents.userId, userId))
      .orderBy(asc(centerStudents.createdAt));
    const groups = await tx
      .select({
        workspace: workspaces.name,
        group: studyGroups.name,
        from: groupEnrollments.startedAt,
        endedAt: groupEnrollments.endedAt,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .innerJoin(studyGroups, eq(studyGroups.id, groupEnrollments.groupId))
      .innerJoin(workspaces, eq(workspaces.id, groupEnrollments.workspaceId))
      .where(eq(centerStudents.userId, userId))
      .orderBy(asc(groupEnrollments.startedAt));
    const attendance = await tx
      .select({
        workspace: workspaces.name,
        group: studyGroups.name,
        at: groupSessions.startsAt,
        status: attendanceRecords.status,
      })
      .from(attendanceRecords)
      .innerJoin(centerStudents, eq(centerStudents.id, attendanceRecords.studentId))
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .innerJoin(workspaces, eq(workspaces.id, attendanceRecords.workspaceId))
      .where(eq(centerStudents.userId, userId))
      .orderBy(asc(groupSessions.startsAt));

    const access = await tx
      .select({
        workspace: workspaces.name,
        title: sql<string | null>`coalesce(${courses.title}, ${books.title})`,
        source: accessGrants.source,
        from: accessGrants.createdAt,
        endsOn: accessGrants.endsOn,
        revokedAt: accessGrants.revokedAt,
      })
      .from(accessGrants)
      .innerJoin(workspaces, eq(workspaces.id, accessGrants.workspaceId))
      .leftJoin(courses, eq(courses.id, accessGrants.courseId))
      .leftJoin(books, eq(books.id, accessGrants.bookId))
      .where(eq(accessGrants.studentUserId, userId))
      .orderBy(asc(accessGrants.createdAt));
    const progress = await tx
      .select({
        course: courses.title,
        lesson: lessons.title,
        percent: lessonProgress.percent,
        completedAt: lessonProgress.completedAt,
      })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
      .innerJoin(courses, eq(courses.id, lessonProgress.courseId))
      .where(eq(lessonProgress.userId, userId))
      .orderBy(asc(lessonProgress.createdAt));

    // Before a questions assignment is due its mark is not shown, here either (D90).
    const hidden = sql<boolean>`coalesce(${assignments.type} = 'QUESTIONS' and ${assignments.dueAt} > now(), false)`;
    const marks = await tx
      .select({
        course: courses.title,
        title: lessons.title,
        submittedAt: examAttempts.submittedAt,
        score: examAttempts.score,
        maxScore: examAttempts.maxScore,
        pendingEssays: examAttempts.pendingEssays,
        hidden,
      })
      .from(examAttempts)
      .innerJoin(lessons, eq(lessons.id, examAttempts.examId))
      .innerJoin(courses, eq(courses.id, lessons.courseId))
      .leftJoin(assignments, eq(assignments.lessonId, lessons.id))
      .where(and(eq(examAttempts.studentUserId, userId), isNotNull(examAttempts.submittedAt)))
      .orderBy(asc(examAttempts.submittedAt));
    const handedIn = await tx
      .select({
        course: courses.title,
        title: lessons.title,
        submittedAt: handIns.submittedAt,
        score: handIns.score,
        maxScore: assignments.maxScore,
        note: handIns.note,
      })
      .from(handIns)
      .innerJoin(assignments, eq(assignments.lessonId, handIns.assignmentId))
      .innerJoin(lessons, eq(lessons.id, handIns.assignmentId))
      .innerJoin(courses, eq(courses.id, lessons.courseId))
      .where(eq(handIns.studentUserId, userId))
      .orderBy(asc(handIns.submittedAt));
    const written = await tx
      .select({ title: lessons.title, text: attemptAnswers.text, at: attemptAnswers.createdAt })
      .from(attemptAnswers)
      .innerJoin(examAttempts, eq(examAttempts.id, attemptAnswers.attemptId))
      .innerJoin(lessons, eq(lessons.id, examAttempts.examId))
      .where(and(eq(examAttempts.studentUserId, userId), sql`${attemptAnswers.text} <> ''`))
      .orderBy(asc(attemptAnswers.createdAt));

    const payments = await tx
      .select({
        workspace: workspaces.name,
        title: sql<string | null>`coalesce(${courses.title}, ${books.title}, ${bundles.title})`,
        piasters: paymentRequests.pricePiasters,
        method: paymentRequests.method,
        sender: paymentRequests.sender,
        reference: paymentRequests.reference,
        state: paymentRequests.state,
        at: paymentRequests.createdAt,
      })
      .from(paymentRequests)
      .innerJoin(workspaces, eq(workspaces.id, paymentRequests.workspaceId))
      .leftJoin(courses, eq(courses.id, paymentRequests.courseId))
      .leftJoin(books, eq(books.id, paymentRequests.bookId))
      .leftJoin(bundles, eq(bundles.id, paymentRequests.bundleId))
      .where(eq(paymentRequests.studentUserId, userId))
      .orderBy(asc(paymentRequests.createdAt));

    const messages = await tx
      .select({
        workspace: workspaces.name,
        type: tickets.type,
        mine: sql<boolean>`${ticketMessages.authorUserId} = ${userId}`,
        fromPlatform: ticketMessages.fromPlatform,
        body: ticketMessages.body,
        picture: sql<boolean>`${ticketMessages.pictureRef} is not null`,
        at: ticketMessages.createdAt,
      })
      .from(ticketMessages)
      .innerJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
      .innerJoin(workspaces, eq(workspaces.id, tickets.workspaceId))
      // The team's notes among themselves are not messages to the person.
      .where(and(eq(tickets.studentUserId, userId), eq(ticketMessages.internal, false)))
      .orderBy(desc(tickets.createdAt), asc(ticketMessages.createdAt));
    const assistant = await tx
      .select({
        lesson: assistantConversations.lessonTitle,
        question: assistantQuestions.body,
        answer: assistantQuestions.answer,
        added: assistantQuestions.added,
        at: assistantQuestions.createdAt,
      })
      .from(assistantQuestions)
      .innerJoin(
        assistantConversations,
        eq(assistantConversations.id, assistantQuestions.conversationId),
      )
      .where(eq(assistantQuestions.studentUserId, userId))
      .orderBy(asc(assistantQuestions.createdAt));
    const reviews = await tx
      .select({
        course: courses.title,
        stars: courseReviews.stars,
        comment: courseReviews.comment,
        reply: courseReviews.reply,
        at: courseReviews.createdAt,
      })
      .from(courseReviews)
      .innerJoin(courses, eq(courses.id, courseReviews.courseId))
      .where(eq(courseReviews.studentUserId, userId))
      .orderBy(asc(courseReviews.createdAt));

    return {
      profile,
      consents,
      devices,
      family,
      teams,
      teachers,
      centers,
      groups,
      attendance,
      access,
      progress,
      marks: marks.map(({ hidden: wait, ...mark }) => (wait ? { ...mark, score: null } : mark)),
      handedIn,
      written,
      payments,
      messages,
      assistant,
      reviews,
    };
  }
}

export type MyData = NonNullable<Awaited<ReturnType<MyDataRepository['of']>>>;
