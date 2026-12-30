import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  BankPage,
  BankQuestion,
  DraftedQuestions,
  draftQuestionsSchema,
  QuestionDifficulty,
  QuestionDrafts,
  QuestionKind,
} from '@edu/shared';
import type { z } from 'zod';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';
import type { QuestionFields } from '../exams/exams.api';

/** What the list shows; an empty value means any. */
export interface BankFilter {
  q: string;
  gradeLevelId: string;
  subjectId: string;
  kind: QuestionKind | '';
  topic: string;
  difficulty: QuestionDifficulty | '';
}

export const ANY_QUESTION: BankFilter = {
  q: '',
  gradeLevelId: '',
  subjectId: '',
  kind: '',
  topic: '',
  difficulty: '',
};

/** Where a question sits in the bank. */
export interface BankPlace {
  gradeLevelId: string;
  subjectId: string;
  topic: string;
  difficulty: QuestionDifficulty | null;
}

/** Calls of the question bank (M9.1). The active workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class BankApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/questions`;
  private readonly draftsBase = `${API}/workspace/question-drafts`;

  list(filter: BankFilter, page: number): Promise<BankPage> {
    let params = new HttpParams().set('page', page);
    for (const [key, value] of Object.entries<string>({ ...filter })) {
      if (value) params = params.set(key, value);
    }
    return this.data(this.http.get<{ data: BankPage }>(this.base, { params }));
  }

  add(fields: QuestionFields & BankPlace): Promise<BankQuestion> {
    return this.data(this.http.post<{ data: BankQuestion }>(this.base, fields));
  }

  update(id: string, fields: QuestionFields & BankPlace): Promise<BankQuestion> {
    return this.data(this.http.put<{ data: BankQuestion }>(`${this.base}/${id}`, fields));
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/${id}`));
  }

  setImage(id: string, file: File): Promise<BankQuestion> {
    return this.data(
      this.http.put<{ data: BankQuestion }>(`${this.base}/${id}/image`, file, {
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      }),
    );
  }

  removeImage(id: string): Promise<BankQuestion> {
    return this.data(this.http.delete<{ data: BankQuestion }>(`${this.base}/${id}/image`));
  }

  // ---- Drafts written with AI (M10.3a) ----

  drafts(): Promise<QuestionDrafts> {
    return this.data(this.http.get<{ data: QuestionDrafts }>(this.draftsBase));
  }

  /** Waits for AI: it can take minutes. */
  writeDrafts(request: z.input<typeof draftQuestionsSchema>): Promise<DraftedQuestions> {
    return this.data(this.http.post<{ data: DraftedQuestions }>(this.draftsBase, request));
  }

  acceptDraft(id: string, fields: QuestionFields & BankPlace): Promise<BankQuestion> {
    return this.data(
      this.http.post<{ data: BankQuestion }>(`${this.draftsBase}/${id}/accept`, fields),
    );
  }

  async dismissDraft(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.draftsBase}/${id}`));
  }

  async turnDrafts(enabled: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${this.draftsBase}/switch`, { enabled }));
  }

  private async data<T>(request: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(request)).data;
  }
}
