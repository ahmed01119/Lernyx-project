import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  CourseDetail,
  CourseKind,
  CourseList,
  LessonKind,
  LessonOutline,
  LessonVisibility,
  UnitOutline,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface CourseFields {
  title: string;
  kind: CourseKind;
  gradeLevelId: string;
  subjectId: string;
  description: string;
  /** Lessons and exams open one after another (M3.4). */
  fixedOrder?: boolean;
}

/** Calls of the course endpoints (M1.1). The active workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class CoursesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  async list(cursor?: string | null, limit = 50): Promise<CourseList> {
    let params = new HttpParams().set('limit', limit);
    if (cursor) params = params.set('cursor', cursor);
    return this.data(this.http.get<{ data: CourseList }>(`${this.base}/courses`, { params }));
  }

  get(id: string): Promise<CourseDetail> {
    return this.data(this.http.get<{ data: CourseDetail }>(`${this.base}/courses/${id}`));
  }

  create(fields: CourseFields): Promise<CourseDetail> {
    return this.data(this.http.post<{ data: CourseDetail }>(`${this.base}/courses`, fields));
  }

  update(id: string, version: number, fields: Partial<CourseFields>): Promise<CourseDetail> {
    return this.data(
      this.http.patch<{ data: CourseDetail }>(`${this.base}/courses/${id}`, {
        ...fields,
        version,
      }),
    );
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/courses/${id}`));
  }

  reorder(id: string, units: UnitOutline[]): Promise<CourseDetail> {
    return this.data(
      this.http.put<{ data: CourseDetail }>(`${this.base}/courses/${id}/outline`, {
        units: units.map((u) => ({ id: u.id, lessonIds: u.lessons.map((l) => l.id) })),
      }),
    );
  }

  addUnit(courseId: string, title: string): Promise<CourseDetail> {
    return this.data(
      this.http.post<{ data: CourseDetail }>(`${this.base}/courses/${courseId}/units`, { title }),
    );
  }

  renameUnit(unitId: string, title: string): Promise<CourseDetail> {
    return this.data(
      this.http.patch<{ data: CourseDetail }>(`${this.base}/units/${unitId}`, { title }),
    );
  }

  removeUnit(unitId: string): Promise<CourseDetail> {
    return this.data(this.http.delete<{ data: CourseDetail }>(`${this.base}/units/${unitId}`));
  }

  /** A lesson, or an exam (M3.1), at the end of the unit. */
  addLesson(
    courseId: string,
    unitId: string,
    title: string,
    kind: LessonKind = 'LESSON',
  ): Promise<CourseDetail> {
    return this.data(
      this.http.post<{ data: CourseDetail }>(`${this.base}/courses/${courseId}/lessons`, {
        unitId,
        title,
        kind,
      }),
    );
  }

  updateLesson(
    lessonId: string,
    version: number,
    fields: { title?: string; description?: string },
  ): Promise<LessonOutline> {
    return this.data(
      this.http.patch<{ data: LessonOutline }>(`${this.base}/lessons/${lessonId}`, {
        ...fields,
        version,
      }),
    );
  }

  removeLesson(lessonId: string): Promise<CourseDetail> {
    return this.data(this.http.delete<{ data: CourseDetail }>(`${this.base}/lessons/${lessonId}`));
  }

  // ---- Publishing (M1.3) ----

  /** Now, or at `publishAt` (an ISO instant). */
  publish(id: string, version: number, publishAt?: string): Promise<CourseDetail> {
    return this.data(
      this.http.post<{ data: CourseDetail }>(`${this.base}/courses/${id}/publish`, {
        version,
        ...(publishAt ? { publishAt } : {}),
      }),
    );
  }

  unpublish(id: string, version: number): Promise<CourseDetail> {
    return this.data(
      this.http.post<{ data: CourseDetail }>(`${this.base}/courses/${id}/unpublish`, { version }),
    );
  }

  archive(id: string, version: number): Promise<CourseDetail> {
    return this.data(
      this.http.post<{ data: CourseDetail }>(`${this.base}/courses/${id}/archive`, { version }),
    );
  }

  releaseLesson(
    lessonId: string,
    version: number,
    release: { visibility: LessonVisibility; releaseAt?: string; isFreePreview: boolean },
  ): Promise<LessonOutline> {
    return this.data(
      this.http.put<{ data: LessonOutline }>(`${this.base}/lessons/${lessonId}/release`, {
        ...release,
        version,
      }),
    );
  }

  private async data<T>(request: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(request)).data;
  }
}
