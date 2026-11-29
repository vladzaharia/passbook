import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { STAFF_MAX_MS } from './staff-binding.ts';

/** The binding has not ended: its `staff_until`, else 12 hours after sign-in. */
export const bindingNotEnded = (scannerId: string, now: number): Check =>
  tenantCheck(
    'staff',
    'EXISTS (SELECT 1 FROM scanners s WHERE s.id = ? AND s.org_id = {org} AND s.mode = {mode} AND COALESCE(s.staff_until, s.staff_since + ?) >= ?)',
    [scannerId, STAFF_MAX_MS, now],
  );
