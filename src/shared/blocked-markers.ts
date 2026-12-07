import type { BlockedUntil } from './tours/lesson-types.ts';

/**
 * Markers that still hold a lesson or chapter back (`marker:<name>` in `blockedUntil`). Remove a
 * name in the PR that lands the work it waits for.
 */
export const BLOCKED_MARKERS: ReadonlySet<string> = new Set([
  'rehearsal-sample',
  // Call manager button and its status tab (#1349).
  'call-manager-1349',
  // The LiveCode pill on the scanner (CF6).
  'livecode-pill-cf6',
  'workbench-lesson-host',
]);

/** Whether a flag or marker still holds something back. Flags are on platform-wide. */
export const blockedNow = (until: BlockedUntil | undefined): boolean =>
  until?.startsWith('marker:') ? BLOCKED_MARKERS.has(until.slice('marker:'.length)) : false;
