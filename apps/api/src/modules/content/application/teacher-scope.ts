import { requestContext } from '../../../common/request-context/request-context.js';

/**
 * The user id of the center teacher acting in this request (M5.2, M5.3), or null for anyone else.
 * A center's teacher works only on the courses linked to them, and on their exams, files and
 * books. Read from the request context rather than `actingMember()`, so the same lookups also
 * serve student routes, where nobody acts as a teacher.
 */
export function actingTeacherId(): string | null {
  const context = requestContext.get();
  return context?.isTeacher && context.userId ? context.userId : null;
}
