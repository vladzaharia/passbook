/** Allowance for a browser clock that runs behind the server's. */
export const CLOCK_SKEW_MS = 60_000;

// The adapters load when a lesson starts, so load time stands for the start until the host sets it.
let started = Date.now() - CLOCK_SKEW_MS;
const firstSeen = new Map<string, number>();

/** Rows made before this time are not the lesson's; 0 admits all (a resumed lesson, where the server still checks). */
export const setLessonStart = (ms: number) => {
  started = ms;
  firstSeen.clear();
};
export const lessonStart = () => started;

/** The first value seen for a key since the lesson began, so a later, larger one marks a change. */
export function firstValue(key: string, value: number): number {
  const known = firstSeen.get(key);
  if (known !== undefined) return known;
  firstSeen.set(key, value);
  return value;
}
