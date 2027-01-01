import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  CourseDetail,
  InvitationSummary,
  TeacherDetail,
  TeacherInvitationRequest,
  TeacherList,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface TeacherProfile {
  subjectIds: string[];
  gradeLevelIds: string[];
}

/** A center's teachers (M5.2) and the teachers of its courses (R3). */
@Injectable({ providedIn: 'root' })
export class TeachersApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async data<T>(call: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(call)).data;
  }

  list(): Promise<TeacherList> {
    return this.data(this.http.get<{ data: TeacherList }>(`${this.base}/teachers`));
  }

  teacher(memberId: string): Promise<TeacherDetail> {
    return this.data(this.http.get<{ data: TeacherDetail }>(`${this.base}/teachers/${memberId}`));
  }

  invite(input: TeacherInvitationRequest): Promise<InvitationSummary> {
    return this.data(this.http.post<{ data: InvitationSummary }>(`${this.base}/teachers`, input));
  }

  async revoke(invitationId: string): Promise<void> {
    await firstValueFrom(
      this.http.post(`${this.base}/teachers/invitations/${invitationId}/revoke`, {}),
    );
  }

  update(memberId: string, input: TeacherProfile): Promise<TeacherDetail> {
    return this.data(
      this.http.patch<{ data: TeacherDetail }>(`${this.base}/teachers/${memberId}`, input),
    );
  }

  setSuspended(memberId: string, suspended: boolean): Promise<TeacherDetail> {
    const action = suspended ? 'suspend' : 'restore';
    return this.data(
      this.http.post<{ data: TeacherDetail }>(`${this.base}/teachers/${memberId}/${action}`, {}),
    );
  }

  setCourseTeachers(courseId: string, teacherUserIds: string[]): Promise<CourseDetail> {
    return this.data(
      this.http.put<{ data: CourseDetail }>(`${this.base}/courses/${courseId}/teachers`, {
        teacherUserIds,
      }),
    );
  }
}
