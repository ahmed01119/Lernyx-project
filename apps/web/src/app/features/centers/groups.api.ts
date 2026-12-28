import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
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
}
