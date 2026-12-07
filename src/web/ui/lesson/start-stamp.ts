import { personKey } from '../../lib/person.ts';

/** Allowance for a browser clock that runs behind the server's. */
export const CLOCK_SKEW_MS = 60_000;

// The adapters load when a lesson starts, so load time stands for the start until the host sets it.
let started = Date.now() - CLOCK_SKEW_MS;

/** Rows made before this time are not the lesson's. */
export const setLessonStart = (ms: number) => {
  started = ms;
};
export const lessonStart = () => started;

const stampKey = (lessonId: string) => personKey(`wl-lesson-start:${lessonId}`);

/**
 * Sets the start for a lesson that begins or comes back. A new start is stamped now and kept per
 * person; a resume reads that stamp, and without one starts from now less the clock allowance (never 0:
 * rows from an earlier run must not tick), and saves it.
 */
export function beginLesson(lessonId: string, resumed: boolean, now = Date.now()): void {
  const key = stampKey(lessonId);
  try {
    if (resumed) {
      const saved = Number(localStorage.getItem(key));
      if (Number.isFinite(saved) && saved > 0) {
        setLessonStart(saved);
        return;
      }
    }
    const at = now - CLOCK_SKEW_MS;
    localStorage.setItem(key, String(at));
    setLessonStart(at);
  } catch {
    // Storage can be blocked: the stamp then lives for this load only.
    setLessonStart(now - CLOCK_SKEW_MS);
  }
}
