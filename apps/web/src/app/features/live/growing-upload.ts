/** Where the bytes go: the storage's upload address. */
export interface UploadPipe {
  /** Sends bytes at `offset`; answers how many the storage holds after them. */
  send(offset: number, chunk: Blob): Promise<number>;
  /** How many the storage holds now. */
  received(): Promise<number>;
  /** The storage will never take more: trying again is of no use. */
  isFinal(error: unknown): boolean;
}

const LONGEST_WAIT_MS = 15_000;

/**
 * Sends a file that is still being made, in order, as it grows (M7.3). A dropped connection holds
 * the bytes back and goes on from what the storage has, however long that takes.
 */
export class GrowingUpload {
  /** Bytes the storage holds. */
  sent = 0;
  private waiting = new Blob([]);
  private closed = false;
  private wake: () => void = () => undefined;
  /** Settles once everything added before `close` is stored, or when the storage refuses more. */
  readonly done: Promise<void>;

  constructor(
    private readonly pipe: UploadPipe,
    private readonly chunkBytes: number,
    private readonly pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {
    this.done = this.run();
  }

  add(part: Blob): void {
    this.waiting = new Blob([this.waiting, part]);
    this.wake();
  }

  /** Nothing more is coming. */
  close(): void {
    this.closed = true;
    this.wake();
  }

  private async run(): Promise<void> {
    let wait = 1000;
    for (;;) {
      if (!this.waiting.size) {
        if (this.closed) return;
        await new Promise<void>((resolve) => (this.wake = resolve));
        continue;
      }
      try {
        const chunk = this.waiting.slice(0, this.chunkBytes);
        this.advance(await this.pipe.send(this.sent, chunk));
        wait = 1000;
      } catch (error) {
        if (this.pipe.isFinal(error)) throw error;
        await this.pause(wait);
        wait = Math.min(wait * 2, LONGEST_WAIT_MS);
        // The storage may hold part of the chunk, or all of it.
        await this.pipe.received().then(
          (stored) => this.advance(stored),
          () => undefined,
        );
      }
    }
  }

  private advance(stored: number): void {
    if (stored <= this.sent) return;
    this.waiting = this.waiting.slice(stored - this.sent);
    this.sent = stored;
  }
}
