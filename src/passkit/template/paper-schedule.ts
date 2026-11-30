/**
 * The `schedule` role: the week an access plan opens the door, as 7 days (Monday first) of 24 hour
 * cells. Hours are wall-clock in the org's zone already, so no zone conversion happens here.
 */
import type { AccessManifest, AccessPlan } from '../types.ts';
import { DAYS, parseSpan } from './access/hours.ts';

const HOUR = 60;
const DAY_MINUTES = 1440;

/** The plan this pass holds: its `plan` input names one of the manifest's plans. */
export function planOf(
  access: AccessManifest | undefined,
  input: Readonly<Record<string, unknown>>,
): AccessPlan | undefined {
  if (!access) return undefined;
  const id = input[access.input.plan];
  return access.plans.find((p) => p.id === id);
}

/** `always` and a guest plan with no hours are open all week; `timed` follows its spans. */
export function scheduleOf(plan: AccessPlan | undefined): boolean[][] | undefined {
  if (!plan) return undefined;
  const open = (on: boolean) => DAYS.map(() => Array.from({ length: 24 }, () => on));
  if (plan.kind === 'always' || (plan.kind === 'guest' && !plan.hours)) return open(true);
  if (!plan.hours) return undefined;
  const week = open(false);
  DAYS.forEach((day, d) => {
    for (const text of plan.hours?.[day] ?? []) {
      const span = parseSpan(text);
      if (!span) continue;
      for (let h = 0; h < 24; h++) {
        if (span.start < (h + 1) * HOUR && span.end > h * HOUR) (week[d] as boolean[])[h] = true;
        // A span past midnight carries into the next day, Sunday into Monday.
        if (span.end > DAY_MINUTES + h * HOUR && span.start < DAY_MINUTES + (h + 1) * HOUR)
          (week[(d + 1) % 7] as boolean[])[h] = true;
      }
    }
  });
  return week;
}
