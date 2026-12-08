/** An early heartbeat is sent at most this often; a change inside the window waits for its end. */
export const EARLY_BEAT_GAP = 2000;

interface BeatClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Sends a heartbeat soon after the reported screen changes: one request in flight, one early beat per gap. */
export function createBeatTrigger(
  clock: BeatClock,
  /** The screen the next heartbeat would report. */
  screen: () => string,
  /** False while stopped or while failures hold the backoff. */
  allowed: () => boolean,
  /** Sends one heartbeat now. */
  fire: () => void,
) {
  let sent: string | null = null;
  let inFlight = false;
  let lastEarly = Number.NEGATIVE_INFINITY;
  let trailing: unknown = null;

  function check() {
    if (trailing !== null) clock.clearTimeout(trailing);
    trailing = null;
    if (inFlight || !allowed() || sent === null || screen() === sent) return;
    const wait = lastEarly + EARLY_BEAT_GAP - clock.now();
    if (wait > 0) {
      trailing = clock.setTimeout(() => {
        trailing = null;
        check();
      }, wait);
      return;
    }
    lastEarly = clock.now();
    fire();
  }

  return {
    /** A heartbeat starts, reporting `screen`. */
    begin(screen: string) {
      inFlight = true;
      sent = screen;
    },
    /** The heartbeat finished and the regular timer is set again. */
    end() {
      inFlight = false;
      check();
    },
    check,
  };
}
