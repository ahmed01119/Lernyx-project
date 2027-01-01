import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { BranchDetail, BranchList, BranchRequest, RoomRequest } from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

/** A center's branches and rooms (M5.1). Every change answers with the branch as it now is. */
@Injectable({ providedIn: 'root' })
export class BranchesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async data<T>(call: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(call)).data;
  }

  list(archived = false): Promise<BranchList> {
    return this.data(
      this.http.get<{ data: BranchList }>(`${this.base}/branches`, {
        params: { archived: String(archived) },
      }),
    );
  }

  branch(id: string): Promise<BranchDetail> {
    return this.data(this.http.get<{ data: BranchDetail }>(`${this.base}/branches/${id}`));
  }

  create(input: BranchRequest): Promise<BranchDetail> {
    return this.data(this.http.post<{ data: BranchDetail }>(`${this.base}/branches`, input));
  }

  update(id: string, input: BranchRequest): Promise<BranchDetail> {
    return this.data(this.http.patch<{ data: BranchDetail }>(`${this.base}/branches/${id}`, input));
  }

  setArchived(id: string, archived: boolean): Promise<BranchDetail> {
    const action = archived ? 'archive' : 'restore';
    return this.data(
      this.http.post<{ data: BranchDetail }>(`${this.base}/branches/${id}/${action}`, {}),
    );
  }

  addRoom(branchId: string, input: RoomRequest): Promise<BranchDetail> {
    return this.data(
      this.http.post<{ data: BranchDetail }>(`${this.base}/branches/${branchId}/rooms`, input),
    );
  }

  updateRoom(id: string, input: RoomRequest): Promise<BranchDetail> {
    return this.data(this.http.patch<{ data: BranchDetail }>(`${this.base}/rooms/${id}`, input));
  }

  setRoomArchived(id: string, archived: boolean): Promise<BranchDetail> {
    const action = archived ? 'archive' : 'restore';
    return this.data(
      this.http.post<{ data: BranchDetail }>(`${this.base}/rooms/${id}/${action}`, {}),
    );
  }
}
