import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AttendanceStatus,
  CardSheet,
  CheckInResult,
  MyCards,
  RollRow,
  SessionRoll,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

/** A session's attendance and the students' cards (M5.6a). */
@Injectable({ providedIn: 'root' })
export class AttendanceApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async data<T>(call: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(call)).data;
  }

  private roll$(sessionId: string): string {
    return `${this.base}/group-sessions/${sessionId}/roll`;
  }

  roll(sessionId: string): Promise<SessionRoll> {
    return this.data(this.http.get<{ data: SessionRoll }>(this.roll$(sessionId)));
  }

  checkIn(sessionId: string, code: string): Promise<CheckInResult> {
    return this.data(
      this.http.post<{ data: CheckInResult }>(`${this.roll$(sessionId)}/check-in`, { code }),
    );
  }

  mark(sessionId: string, studentId: string, status: AttendanceStatus): Promise<RollRow> {
    return this.data(
      this.http.put<{ data: RollRow }>(`${this.roll$(sessionId)}/${studentId}`, { status }),
    );
  }

  async clear(sessionId: string, studentId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.roll$(sessionId)}/${studentId}`));
  }

  groupCards(groupId: string): Promise<CardSheet> {
    return this.data(this.http.get<{ data: CardSheet }>(`${this.base}/groups/${groupId}/cards`));
  }

  studentCard(studentId: string): Promise<CardSheet> {
    return this.data(
      this.http.get<{ data: CardSheet }>(`${this.base}/center-students/${studentId}/card`),
    );
  }

  renewCard(studentId: string): Promise<CardSheet> {
    return this.data(
      this.http.post<{ data: CardSheet }>(`${this.base}/center-students/${studentId}/card`, {}),
    );
  }

  /** The signed-in student's own cards, one per center. */
  myCards(): Promise<MyCards> {
    return this.data(this.http.get<{ data: MyCards }>(`${API}/learn/center-cards`));
  }
}
