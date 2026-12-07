import { RULE_COPY } from '../../../shared/copy/scan-practice.ts';

import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { PRINT_WAIVABLE } from './staff-kit-waivable.ts';

/** True when any of the listed red reasons is one a manager may waive at this door. */
export function anyWaivable(reasons: Iterable<string>): boolean {
  for (const r of reasons) if (PRINT_WAIVABLE.has(r)) return true;
  return false;
}

/**
 * The red "Do" line. The frozen rule says "Not even a manager", which is wrong where a refusal can be
 * waived: then only its first sentence stands, followed by what a manager can do.
 */
export function redDoLine(waivable: boolean): string {
  const full = RULE_COPY.no.action;
  if (!waivable) return full;
  const first = full.split(/(?<=\.)\s/)[0] ?? full;
  return `${first} ${PACK_COPY.managerMay}`;
}
