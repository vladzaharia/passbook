import type { Mark, Snapshot } from './evaluate.ts';
import { type Made, rememberMarks, type StoreDeps } from './store-support.ts';

/** Tries per refused mark, and the first wait between them. */
export const MARK_TRIES = 3;
export const MARK_BACKOFF_MS = 1000;

/** A 4xx answer is the same on every try; a network error or a 5xx may pass. */
export const isTerminal = (err: unknown): boolean => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
};

/** A step plus the rows its check marked: a new row is a new attempt. */
export const markKey = (step: string, marks: readonly Mark[]): string =>
  `${step}|${marks.map((m) => `${m.kind}:${m.id}`).join(',')}`;

interface Refusal {
  step: string;
  key: string;
  tries: number;
  terminal: boolean;
  until: number;
}

/**
 * Stores the rows a check marked before the step passes. A 4xx other than 429 stops for those
 * rows; anything else is retried with backoff, `MARK_TRIES` in all. Nothing is sent while a mark
 * is in flight or waiting.
 */
export function createMarker(
  deps: Pick<StoreDeps, 'onMade' | 'onMarkFailed' | 'onMarkSaved'>,
  /** `retry` looks at the page again after a wait; `emit` shows the "Not saved" state. */
  hooks: { retry(): void; emit(): void },
) {
  let marking = false;
  /** Bumped on every reset, so a mark that settles after the run ended changes nothing. */
  let run = 0;
  let refusal: Refusal | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  function refused(err: unknown, step: string, key: string) {
    const terminal = isTerminal(err);
    const tries = refusal?.key === key ? refusal.tries + 1 : 1;
    const until = Date.now() + MARK_BACKOFF_MS * 2 ** (tries - 1);
    refusal = { step, key, tries, terminal, until };
    clearTimer();
    if (!terminal && tries < MARK_TRIES)
      timer = setTimeout(() => {
        timer = null;
        hooks.retry();
      }, until - Date.now());
  }

  return {
    /** True while nothing may be sent for `key`: in flight, final, out of tries or waiting. */
    blocked(key: string): boolean {
      if (marking) return true;
      const f = refusal;
      if (!f || f.key !== key) return false;
      return f.terminal || f.tries >= MARK_TRIES || Date.now() < f.until;
    },
    /** The step's last mark was refused and has not been saved since. */
    failedFor: (step: string): boolean => refusal?.step === step,
    /**
     * Keeps the rows a passing check marked. True when the step may pass now; false while they are
     * stored, after the server refused them, or until they are saved (then `passed` runs).
     */
    remember(a: {
      step: string;
      lessonId: string;
      marks: readonly Mark[];
      snap: Snapshot;
      made: Made[];
      setMade(made: Made[]): void;
      passed(): void;
    }): boolean {
      const key = markKey(a.step, a.marks);
      if (this.blocked(key)) return false;
      const before = a.made;
      const next = rememberMarks(a.made, a.marks, a.snap);
      a.setMade(next.made);
      if (next.added.length === 0) return true;
      const mine = run;
      marking = true;
      void Promise.all(next.added.map((m) => deps.onMade?.(a.lessonId, m))).then(
        () => {
          if (mine !== run) return;
          marking = false;
          if (refusal) deps.onMarkSaved?.(a.lessonId);
          refusal = null;
          a.passed();
        },
        (err) => {
          if (mine !== run) return;
          marking = false;
          a.setMade(before);
          refused(err, a.step, key);
          hooks.emit();
          deps.onMarkFailed?.(a.lessonId, err);
        },
      );
      return false;
    },
    reset() {
      run++;
      marking = false;
      refusal = null;
      clearTimer();
    },
  };
}
