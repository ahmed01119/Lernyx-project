import { signal } from '@angular/core';
import type { AttemptAnswer } from '@edu/shared';

export type SyncStatus = 'saved' | 'saving' | 'offline' | 'finished';

/** Where answers not yet confirmed by the server wait, per attempt. */
export interface AnswerStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SyncOptions {
  send: (answers: AttemptAnswer[]) => Promise<void>;
  /** The server no longer takes answers: the attempt was closed. */
  isFinished: (error: unknown) => boolean;
  store: AnswerStore | null;
  /** Wait after a choice before sending, so quick changes go together. */
  debounceMs?: number;
  /** Wait before trying again after a failure. */
  retryMs?: number;
}

const key = (attemptId: string) => `lx.attempt.${attemptId}`;

/**
 * Keeps a student's answers in step with the server (M3.2). Every choice is kept on the device
 * first, then sent; when the connection drops, answers wait on the device (they survive a reload)
 * and are sent once it is back. A later change to the same question replaces the waiting one.
 */
export class AnswerSync {
  readonly answers = signal<Record<string, AttemptAnswer>>({});
  readonly status = signal<SyncStatus>('saved');
  private readonly pending = new Map<string, AttemptAnswer>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sending: Promise<void> | null = null;
  private readonly debounceMs: number;
  private readonly retryMs: number;

  constructor(
    private readonly attemptId: string,
    private readonly options: SyncOptions,
  ) {
    this.debounceMs = options.debounceMs ?? 500;
    this.retryMs = options.retryMs ?? 5000;
  }

  /** Starts from the server's answers, with any still waiting on this device on top. */
  restore(server: AttemptAnswer[]): void {
    const all: Record<string, AttemptAnswer> = {};
    for (const a of server) all[a.questionId] = a;
    for (const a of this.readStored()) {
      all[a.questionId] = a;
      this.pending.set(a.questionId, a);
    }
    this.answers.set(all);
    if (this.pending.size) this.schedule(0);
  }

  set(answer: AttemptAnswer): void {
    if (this.status() === 'finished') return;
    this.answers.update((all) => ({ ...all, [answer.questionId]: answer }));
    this.pending.set(answer.questionId, answer);
    this.writeStored();
    this.schedule(this.debounceMs);
  }

  /** Answers not yet confirmed by the server. */
  get waiting(): number {
    return this.pending.size;
  }

  /** Sends what is waiting now; resolves once the server confirmed it (or it failed). */
  async flush(): Promise<boolean> {
    this.clearTimer();
    while (this.sending) await this.sending;
    if (!this.pending.size) {
      if (this.status() !== 'finished') this.status.set('saved');
      return true;
    }
    if (this.status() === 'finished') return false;
    const batch = [...this.pending.values()];
    this.status.set('saving');
    let ok = false;
    this.sending = this.options
      .send(batch)
      .then(() => {
        ok = true;
        // Only what did not change while it was on its way.
        for (const a of batch) {
          if (this.pending.get(a.questionId) === a) this.pending.delete(a.questionId);
        }
        this.writeStored();
        this.status.set(this.pending.size ? 'saving' : 'saved');
        if (this.pending.size) this.schedule(0);
      })
      .catch((error: unknown) => {
        if (this.options.isFinished(error)) {
          this.status.set('finished');
          return;
        }
        this.status.set('offline');
        this.schedule(this.retryMs);
      })
      .finally(() => (this.sending = null));
    await this.sending;
    return ok;
  }

  /** Back online: try at once instead of waiting. */
  online(): void {
    if (this.pending.size) this.schedule(0);
  }

  /** The attempt was submitted: nothing is kept on the device any more. */
  done(): void {
    this.clearTimer();
    this.pending.clear();
    this.options.store?.removeItem(key(this.attemptId));
  }

  destroy(): void {
    this.clearTimer();
  }

  private schedule(ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private readStored(): AttemptAnswer[] {
    try {
      const raw = this.options.store?.getItem(key(this.attemptId));
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? (parsed as AttemptAnswer[]) : [];
    } catch {
      return [];
    }
  }

  private writeStored(): void {
    const store = this.options.store;
    if (!store) return;
    try {
      if (this.pending.size)
        store.setItem(key(this.attemptId), JSON.stringify([...this.pending.values()]));
      else store.removeItem(key(this.attemptId));
    } catch {
      // Storage full or blocked: answers still go to the server.
    }
  }
}
