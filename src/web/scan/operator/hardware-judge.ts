import { WEDGE_SLOW } from '../input/wedge-detector.ts';
import type { GateClock } from './keys-gate.ts';

/**
 * Decides whether a run of keys came from a keyboard, for the input-mode flip. The quiet gate only
 * catches fast bursts; a slow reader types 80 to 150 ms apart and would pass for a person. So a
 * letter's signal is held back and judged on the slow profile: a run of four or more keys that ends
 * in Tab or Enter, or that the wedge takes as a scan, is a reader's and is dropped. A key after a
 * pause longer than the slow gap, or a run that goes quiet unfinished, is a person's and signals.
 */
export class HardwareJudge {
  private run = 0;
  private last = 0;
  private timer: unknown = null;
  private readonly clock: GateClock;
  private readonly signal: () => void;

  constructor(clock: GateClock, signal: () => void) {
    this.clock = clock;
    this.signal = signal;
  }

  /** A letter a person at the keyboard may have typed starts a run, unless one is running. */
  start(t: number): void {
    if (this.run > 0) return;
    this.run = 1;
    this.last = t;
    this.arm();
  }

  /** Any key of a run: true while a run is going. A pause beyond the slow gap ends it as a person's. */
  extend(t: number): boolean {
    if (this.run === 0) return false;
    if (t - this.last > WEDGE_SLOW.maxGapMs) {
      this.release();
      return false;
    }
    this.run += 1;
    this.last = t;
    this.arm();
    return true;
  }

  /** Tab or Enter at `t`: true when it ends a reader's code, so it signals nothing. */
  ends(t: number): boolean {
    if (this.run < WEDGE_SLOW.minLength || t - this.last > WEDGE_SLOW.idleAcceptMs) return false;
    this.discard();
    return true;
  }

  /** The wedge took the run as a scan. */
  discard(): void {
    this.run = 0;
    this.disarm();
  }

  dispose(): void {
    this.discard();
  }

  private release(): void {
    this.discard();
    this.signal();
  }

  private arm(): void {
    this.disarm();
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.release();
    }, WEDGE_SLOW.idleAcceptMs);
  }

  private disarm(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
