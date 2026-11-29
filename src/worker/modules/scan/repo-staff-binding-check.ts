import { type Check, rawCheck } from '../../platform/authority-checks.ts';
import { STAFF_MAX_MS } from './staff-binding.ts';

/** The binding has not ended: its `staff_until`, else 12 hours after sign-in. */
export const bindingNotEnded = (scannerId: string, now: number): Check =>
  rawCheck(
    'staff',
    'EXISTS (SELECT 1 FROM scanners s WHERE s.id = ? AND COALESCE(s.staff_until, s.staff_since + ?) >= ?)',
    [scannerId, STAFF_MAX_MS, now],
  );
