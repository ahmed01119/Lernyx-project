import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AddSessionRequest,
  DaySessions,
  EnrollInput,
  EnrollResult,
  GroupStudents,
  GroupWaitlist,
  TransferTarget,
  WithdrawInput,
  StudentLookup,
  GroupDetail,
  GroupList,
  GroupOptions,
  GroupRequest,
  GroupSlotRequest,
  Timetable,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface GroupFilter {
  archived?: boolean;
  branchId?: string;
  teacherUserId?: string;
  subjectId?: string;
  gradeLevelId?: string;
}

export interface TimetableFilter {
  week?: string;
  branchId?: string;
  roomId?: string;
  teacherUserId?: string;
  mine?: boolean;
}

/** Drops empty values, so the query carries only the filters in use. */
function params(filter: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filter)
      .filter(([, v]) => v !== undefined && v !== '' && v !== null)
      .map(([k, v]) => [k, String(v)]),
  );
}

/** A center's groups and weekly timetable (M5.3). Every change answers with the group. */
@Injectable({ providedIn: 'root' })
export class GroupsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async data<T>(call: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(call)).data;
  }

  list(filter: GroupFilter): Promise<GroupList> {
    return this.data(
      this.http.get<{ data: GroupList }>(`${this.base}/groups`, { params: params(filter) }),
    );
  }

  options(): Promise<GroupOptions> {
    return this.data(this.http.get<{ data: GroupOptions }>(`${this.base}/groups/options`));
  }

  group(id: string): Promise<GroupDetail> {
    return this.data(this.http.get<{ data: GroupDetail }>(`${this.base}/groups/${id}`));
  }

  create(input: GroupRequest): Promise<GroupDetail> {
    return this.data(this.http.post<{ data: GroupDetail }>(`${this.base}/groups`, input));
  }

  update(id: string, input: GroupRequest): Promise<GroupDetail> {
    return this.data(this.http.patch<{ data: GroupDetail }>(`${this.base}/groups/${id}`, input));
  }

  setSlots(id: string, slots: GroupSlotRequest[]): Promise<GroupDetail> {
    return this.data(
      this.http.put<{ data: GroupDetail }>(`${this.base}/groups/${id}/slots`, { slots }),
    );
  }

  setArchived(id: string, archived: boolean): Promise<GroupDetail> {
    const action = archived ? 'archive' : 'restore';
    return this.data(
      this.http.post<{ data: GroupDetail }>(`${this.base}/groups/${id}/${action}`, {}),
    );
  }

  timetable(filter: TimetableFilter): Promise<Timetable> {
    return this.data(
      this.http.get<{ data: Timetable }>(`${this.base}/timetable`, { params: params(filter) }),
    );
  }

  /** The group's students now (M5.5a). */
  async students(id: string): Promise<GroupStudents> {
    const url = `${API}/workspace/groups/${id}/students`;
    return (await firstValueFrom(this.http.get<{ data: GroupStudents }>(url))).data;
  }

  /** What the platform knows about a phone, before the desk types a name. */
  async lookup(phone: string): Promise<StudentLookup> {
    const url = `${API}/workspace/center-students/lookup`;
    return (
      await firstValueFrom(this.http.get<{ data: StudentLookup }>(url, { params: { phone } }))
    ).data;
  }

  async enroll(id: string, body: EnrollInput): Promise<EnrollResult> {
    const url = `${API}/workspace/groups/${id}/students`;
    return (await firstValueFrom(this.http.post<{ data: EnrollResult }>(url, body))).data;
  }

  /** Who waits for a place, offers first (M5.5b). */
  async waitlist(id: string): Promise<GroupWaitlist> {
    const url = `${API}/workspace/groups/${id}/waitlist`;
    return (await firstValueFrom(this.http.get<{ data: GroupWaitlist }>(url))).data;
  }

  async wait(id: string, body: EnrollInput): Promise<GroupWaitlist> {
    const url = `${API}/workspace/groups/${id}/waitlist`;
    return (await firstValueFrom(this.http.post<{ data: GroupWaitlist }>(url, body))).data;
  }

  /** The desk gives an offered place itself, e.g. after calling a student with no account. */
  async give(entryId: string): Promise<EnrollResult> {
    const url = `${API}/workspace/waitlist/${entryId}/enroll`;
    return (await firstValueFrom(this.http.post<{ data: EnrollResult }>(url, {}))).data;
  }

  /** Open groups a student of this group can move to (M5.5c). */
  async transferTargets(id: string): Promise<TransferTarget[]> {
    const url = `${API}/workspace/groups/${id}/transfer-targets`;
    return (await firstValueFrom(this.http.get<{ data: TransferTarget[] }>(url))).data;
  }

  /** Moves a student; answers with the group they left. */
  async transfer(enrollmentId: string, toGroupId: string): Promise<EnrollResult> {
    const url = `${API}/workspace/enrollments/${enrollmentId}/transfer`;
    return (await firstValueFrom(this.http.post<{ data: EnrollResult }>(url, { toGroupId }))).data;
  }

  async withdraw(enrollmentId: string, body: WithdrawInput): Promise<GroupStudents> {
    const url = `${API}/workspace/enrollments/${enrollmentId}/withdraw`;
    return (await firstValueFrom(this.http.post<{ data: GroupStudents }>(url, body))).data;
  }

  async unwait(entryId: string): Promise<GroupWaitlist> {
    const url = `${API}/workspace/waitlist/${entryId}/remove`;
    return (await firstValueFrom(this.http.post<{ data: GroupWaitlist }>(url, {}))).data;
  }

  /** Cancels a session to come (M5.7); answers with the group. */
  cancelSession(sessionId: string, reason: string): Promise<GroupDetail> {
    const url = `${this.base}/group-sessions/${sessionId}/cancel`;
    return this.data(this.http.post<{ data: GroupDetail }>(url, { reason: reason || null }));
  }

  restoreSession(sessionId: string): Promise<GroupDetail> {
    const url = `${this.base}/group-sessions/${sessionId}/restore`;
    return this.data(this.http.post<{ data: GroupDetail }>(url, {}));
  }

  /** A make-up in place of a cancelled session, or an added one. */
  addSession(groupId: string, input: AddSessionRequest): Promise<GroupDetail> {
    const url = `${this.base}/groups/${groupId}/sessions`;
    return this.data(this.http.post<{ data: GroupDetail }>(url, input));
  }

  /** The sessions still to come on a branch's day, before they are all cancelled. */
  day(branchId: string, date: string): Promise<DaySessions> {
    const url = `${this.base}/branches/${branchId}/day`;
    return this.data(this.http.get<{ data: DaySessions }>(url, { params: { date } }));
  }

  cancelDay(branchId: string, date: string, reason: string): Promise<{ cancelled: number }> {
    const url = `${this.base}/branches/${branchId}/day/cancel`;
    return this.data(
      this.http.post<{ data: { cancelled: number } }>(url, { date, reason: reason || null }),
    );
  }
}
