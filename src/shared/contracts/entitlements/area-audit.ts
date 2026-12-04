import { type EntitlementDef, flag, limit } from './kinds.ts';

export const AREA_AUDIT = {
  // Days an audit entry is kept, applied through `retention_epochs`: clamped to the platform floor (365) and to 2,555; null keeps every entry.
  'audit.retentionDays': limit([365, 365, 365, 730, 1095, 2555, null, 365, 365]),
  'audit.export': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  // The activity report by template; the overview stays on every plan.
  'reports.full': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
