/** Longest step between two time updates still counted as playing (a bigger one is a seek). */
const MAX_STEP_SECONDS = 3;

/**
 * Collects the stretches of a video that actually played, from the player's time updates, so the
 * server can count what was watched (M1.5a). A jump (seek) starts a new stretch and is not counted.
 */
export class WatchTracker {
  private ranges: [number, number][] = [];
  private current: [number, number] | null = null;

  /** A time update while playing. */
  tick(time: number, playing: boolean): void {
    if (!playing) {
      this.close();
      return;
    }
    if (this.current && time >= this.current[1] && time - this.current[1] <= MAX_STEP_SECONDS) {
      this.current[1] = time;
      return;
    }
    // Started, or jumped.
    this.close();
    this.current = [time, time];
  }

  /** Ends the stretch in progress (pause, seek, end). */
  close(): void {
    if (this.current && this.current[1] > this.current[0]) this.ranges.push(this.current);
    this.current = null;
  }

  /** The stretches since the last call; a stretch still playing continues from where it is. */
  take(): [number, number][] {
    const out = [...this.ranges];
    if (this.current && this.current[1] > this.current[0]) {
      out.push([this.current[0], this.current[1]]);
      this.current = [this.current[1], this.current[1]];
    }
    this.ranges = [];
    return out.slice(-60).map(([s, e]) => [round(s), round(e)]);
  }
}

const round = (n: number) => Math.round(n * 10) / 10;
