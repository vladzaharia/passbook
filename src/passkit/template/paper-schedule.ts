/**
 * The `schedule` role: the week an access plan opens the door, as 7 days (Monday first) of 24 hour
 * cells. Hours are wall-clock in the org's zone already, so no zone conversion happens here.
 */
import type { AccessManifest, AccessPlan, WeeklyHours } from '../types.ts';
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

const allOpen = (on: boolean) => DAYS.map(() => Array.from({ length: 24 }, () => on));

function weekOf(hours: WeeklyHours): boolean[][] {
  const week = allOpen(false);
  DAYS.forEach((day, d) => {
    for (const text of hours[day] ?? []) {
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

/**
 * `always` and a guest plan with no hours are open all week; `timed` follows its spans. A zone
 * grant's own hours narrow the plan's, as the door does: a cell is open when the plan is open and
 * some grant is.
 */
export function scheduleOf(plan: AccessPlan | undefined): boolean[][] | undefined {
  if (!plan) return undefined;
  const open = plan.kind === 'always' || (plan.kind === 'guest' && !plan.hours);
  if (!open && !plan.hours) return undefined;
  const base = open ? allOpen(true) : weekOf(plan.hours as WeeklyHours);
  const grants = plan.zones.map((g) => (g.hours ? weekOf(g.hours) : undefined));
  if (grants.length === 0 || grants.some((g) => !g)) return base;
  return base.map((day, d) => day.map((on, h) => on && grants.some((g) => g?.[d]?.[h] === true)));
}
