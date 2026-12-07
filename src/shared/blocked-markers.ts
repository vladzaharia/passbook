/**
 * Markers that still hold a lesson or chapter back (`marker:<name>` in `blockedUntil`). Remove a
 * name in the PR that lands the work it waits for.
 */
export const BLOCKED_MARKERS: ReadonlySet<string> = new Set([
  'rehearsal-sample',
  'workbench-lesson-host',
]);
