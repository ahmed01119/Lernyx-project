import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AnswerReveal, ExamDetail, QuestionDifficulty, QuestionKind } from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface ExamSettingsFields {
  title: string;
  instructions: string;
  durationMinutes: number | null;
  opensAt: string | null;
  closesAt: string | null;
  maxAttempts: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  reveal: AnswerReveal;
  passPercent: number | null;
  /** The video of the lesson before it that the exam follows (M3.4b); null: the whole lesson. */
  afterMediaId: string | null;
}

export interface QuestionFields {
  kind: QuestionKind;
  body: string;
  points: number;
  explanation: string;
  options: { body: string; isCorrect: boolean }[];
  answer: boolean | null;
}

/** Calls of the exam endpoints (M3.1). The active workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class ExamsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/exams`;

  get(id: string): Promise<ExamDetail> {
    return this.data(this.http.get<{ data: ExamDetail }>(`${this.base}/${id}`));
  }

  saveSettings(id: string, version: number, fields: ExamSettingsFields): Promise<ExamDetail> {
    return this.data(
      this.http.patch<{ data: ExamDetail }>(`${this.base}/${id}`, { ...fields, version }),
    );
  }

  addQuestion(id: string, fields: QuestionFields): Promise<ExamDetail> {
    return this.data(this.http.post<{ data: ExamDetail }>(`${this.base}/${id}/questions`, fields));
  }

  /** Copies questions of the bank to the end of the exam (M9.1). */
  addFromBank(id: string, questionIds: string[]): Promise<ExamDetail> {
    return this.data(
      this.http.post<{ data: ExamDetail }>(`${this.base}/${id}/questions/from-bank`, {
        questionIds,
      }),
    );
  }

  /** Keeps a copy of the exam's question in the bank (M9.1). */
  saveToBank(
    id: string,
    questionId: string,
    place: { topic: string; difficulty: QuestionDifficulty | null },
  ): Promise<ExamDetail> {
    return this.data(
      this.http.post<{ data: ExamDetail }>(
        `${this.base}/${id}/questions/${questionId}/bank`,
        place,
      ),
    );
  }

  updateQuestion(id: string, questionId: string, fields: QuestionFields): Promise<ExamDetail> {
    return this.data(
      this.http.put<{ data: ExamDetail }>(`${this.base}/${id}/questions/${questionId}`, fields),
    );
  }

  removeQuestion(id: string, questionId: string): Promise<ExamDetail> {
    return this.data(
      this.http.delete<{ data: ExamDetail }>(`${this.base}/${id}/questions/${questionId}`),
    );
  }

  reorder(id: string, questionIds: string[]): Promise<ExamDetail> {
    return this.data(
      this.http.put<{ data: ExamDetail }>(`${this.base}/${id}/questions/order`, { questionIds }),
    );
  }

  setImage(id: string, questionId: string, file: File): Promise<ExamDetail> {
    return this.data(
      this.http.put<{ data: ExamDetail }>(
        `${this.base}/${id}/questions/${questionId}/image`,
        file,
        {
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
        },
      ),
    );
  }

  removeImage(id: string, questionId: string): Promise<ExamDetail> {
    return this.data(
      this.http.delete<{ data: ExamDetail }>(`${this.base}/${id}/questions/${questionId}/image`),
    );
  }

  private async data<T>(request: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(request)).data;
  }
}
