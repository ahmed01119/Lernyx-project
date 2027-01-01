import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ASSISTANT_CONSENT_VERSION, type ChildAssistant } from '@edu/shared';
import type {
  ChildPage,
  ChildWeek,
  CurrentUser,
  FamilyPerson,
  MyParents,
  OtpChallenge,
  ParentCode,
  WeekMessageSettings,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Parents and children (M6.1): the student's side and the parent's. */
@Injectable({ providedIn: 'root' })
export class FamilyApi {
  private readonly http = inject(HttpClient);

  async parents(): Promise<MyParents> {
    return (await firstValueFrom(this.http.get<{ data: MyParents }>(`${API}/family/parents`))).data;
  }

  async makeCode(): Promise<ParentCode> {
    const url = `${API}/family/parents/code`;
    return (await firstValueFrom(this.http.post<{ data: ParentCode }>(url, {}))).data;
  }

  async removeParent(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/family/parents/${encodeURIComponent(id)}`));
  }

  async children(): Promise<FamilyPerson[]> {
    const url = `${API}/family/children`;
    return (await firstValueFrom(this.http.get<{ data: FamilyPerson[] }>(url))).data;
  }

  async addChild(code: string): Promise<FamilyPerson> {
    const url = `${API}/family/children`;
    return (await firstValueFrom(this.http.post<{ data: FamilyPerson }>(url, { code }))).data;
  }

  async child(id: string): Promise<ChildPage> {
    const url = `${API}/family/children/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: ChildPage }>(url))).data;
  }

  async week(id: string, from: string): Promise<ChildWeek> {
    const url = `${API}/family/children/${encodeURIComponent(id)}/weeks/${encodeURIComponent(from)}`;
    return (await firstValueFrom(this.http.get<{ data: ChildWeek }>(url))).data;
  }

  /** The student's assistant (M10.4a). */
  async assistant(id: string): Promise<ChildAssistant> {
    return (await firstValueFrom(this.http.get<{ data: ChildAssistant }>(this.assistantUrl(id))))
      .data;
  }

  /** Turning it on says that both things on the page were confirmed. */
  async setAssistant(id: string, on: boolean): Promise<ChildAssistant> {
    const body = on
      ? { on, guardian: true, age: true, version: ASSISTANT_CONSENT_VERSION }
      : { on };
    const url = this.assistantUrl(id);
    return (await firstValueFrom(this.http.put<{ data: ChildAssistant }>(url, body))).data;
  }

  private assistantUrl(id: string): string {
    return `${API}/family/children/${encodeURIComponent(id)}/assistant`;
  }

  async weekMessages(): Promise<WeekMessageSettings> {
    const url = `${API}/family/week-messages`;
    return (await firstValueFrom(this.http.get<{ data: WeekMessageSettings }>(url))).data;
  }

  async setWeekMessages(on: boolean): Promise<WeekMessageSettings> {
    const url = `${API}/family/week-messages`;
    return (await firstValueFrom(this.http.put<{ data: WeekMessageSettings }>(url, { on }))).data;
  }

  /** Sends a code to a phone the account does not have yet; returns what confirms it. */
  async addPhone(identifier: string): Promise<string> {
    const url = `${API}/me/identifiers`;
    const { data } = await firstValueFrom(
      this.http.post<{ data: OtpChallenge }>(url, { identifier }),
    );
    return data.verificationId;
  }

  async confirmPhone(verificationId: string, code: string): Promise<string | null> {
    const url = `${API}/me/identifiers/confirm`;
    const { data } = await firstValueFrom(
      this.http.post<{ data: CurrentUser }>(url, { verificationId, code }),
    );
    return data.phone;
  }

  async removeChild(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/family/children/${encodeURIComponent(id)}`));
  }
}
