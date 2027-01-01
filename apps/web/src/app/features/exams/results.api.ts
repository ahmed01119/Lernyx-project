import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { ExamResults, MyResult, StudentExamMark } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Results (M3.3b): for the team in the active workspace, and the student's own. */
@Injectable({ providedIn: 'root' })
export class ResultsApi {
  private readonly http = inject(HttpClient);

  async exam(examId: string): Promise<ExamResults> {
    const url = `${API}/workspace/results/exams/${encodeURIComponent(examId)}`;
    return (await firstValueFrom(this.http.get<{ data: ExamResults }>(url))).data;
  }

  async student(userId: string): Promise<StudentExamMark[]> {
    const url = `${API}/workspace/results/students/${encodeURIComponent(userId)}`;
    return (await firstValueFrom(this.http.get<{ data: StudentExamMark[] }>(url))).data;
  }

  async mine(): Promise<MyResult[]> {
    return (await firstValueFrom(this.http.get<{ data: MyResult[] }>(`${API}/learn/results`))).data;
  }
}
