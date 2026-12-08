/** Clock skew allowed between this page and the server for `since` checks. */
const START_SKEW_MS = 15_000;
const stampKey = (lessonId: string) => `lesson-start:${lessonId}`;

/** The start of a run, kept in this browser so a reload keeps the cut-off: absent when none was kept. */
function readStamp(lessonId: string): number | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  const n = Number(localStorage.getItem(stampKey(lessonId)));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function writeStamp(lessonId: string, at: number | undefined): void {
  if (typeof localStorage === 'undefined') return;
  if (at === undefined) localStorage.removeItem(stampKey(lessonId));
  else localStorage.setItem(stampKey(lessonId), String(at));
}

/**
 * The cut-off for a run, with clock skew allowed. A fresh start is now. A resume takes the server's stamp, else the
 * browser's cache; with neither it is the read time, so nothing made earlier ticks (fail closed).
 */
export function startStampOf(lessonId: string, resume: boolean, server?: number | null): number {
  const kept = resume ? readStamp(lessonId) : undefined;
  const stamp =
    resume && server == null && kept !== undefined
      ? kept
      : (resume && server != null ? server : Date.now()) -
        (resume && server == null ? 0 : START_SKEW_MS);
  writeStamp(lessonId, stamp);
  return stamp;
}
