import type { AttemptAnswer } from '@edu/shared';
import { AnswerSync, type AnswerStore } from './answer-sync';

class MemoryStore implements AnswerStore {
  readonly data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const answer = (questionId: string, optionIds: string[] = []): AttemptAnswer => ({
  questionId,
  optionIds,
  answer: null,
  text: '',
});

describe('AnswerSync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends answers together after a short wait, latest choice winning', async () => {
    const sent: AttemptAnswer[][] = [];
    const sync = new AnswerSync('a1', {
      send: (a) => (sent.push(a), Promise.resolve()),
      isFinished: () => false,
      store: new MemoryStore(),
    });
    sync.set(answer('q1', ['x']));
    sync.set(answer('q1', ['y']));
    sync.set(answer('q2', ['z']));
    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toEqual([[answer('q1', ['y']), answer('q2', ['z'])]]);
    expect(sync.status()).toBe('saved');
    expect(sync.waiting).toBe(0);
  });

  it('keeps answers on the device while offline, and sends them after a reload', async () => {
    const store = new MemoryStore();
    let up = false;
    const sent: AttemptAnswer[][] = [];
    const send = (a: AttemptAnswer[]) =>
      up ? (sent.push(a), Promise.resolve()) : Promise.reject(new Error('offline'));
    const first = new AnswerSync('a1', { send, isFinished: () => false, store });
    first.set(answer('q1', ['x']));
    await vi.advanceTimersByTimeAsync(600);
    expect(first.status()).toBe('offline');
    expect(store.data.get('lx.attempt.a1')).toContain('q1');
    first.destroy();

    // The page is opened again; the server still has an older answer.
    up = true;
    const second = new AnswerSync('a1', { send, isFinished: () => false, store });
    second.restore([answer('q1', ['old']), answer('q2', ['kept'])]);
    expect(second.answers()['q1'].optionIds).toEqual(['x']);
    expect(second.answers()['q2'].optionIds).toEqual(['kept']);
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toEqual([[answer('q1', ['x'])]]);
    expect(store.data.has('lx.attempt.a1')).toBe(false);
  });

  it('stops when the server says the attempt is over', async () => {
    const sync = new AnswerSync('a1', {
      send: () => Promise.reject(new Error('ATTEMPT_FINISHED')),
      isFinished: () => true,
      store: null,
    });
    sync.set(answer('q1', ['x']));
    expect(await sync.flush()).toBe(false);
    expect(sync.status()).toBe('finished');
    sync.set(answer('q2', ['y']));
    expect(sync.answers()['q2']).toBeUndefined();
  });
});
