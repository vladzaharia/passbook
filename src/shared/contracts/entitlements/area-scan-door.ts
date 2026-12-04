import { type EntitlementDef, flag, level, limit } from './kinds.ts';

export const AREA_SCAN_DOOR = {
  // Scanner rules: `inout` adds check-out, `capacity` adds a hard limit. Checked where a rule is saved.
  'scanning.rules': level(
    ['basic', 'inout', 'capacity'],
    ['basic', 'inout', 'inout', 'capacity', 'capacity', 'capacity', 'capacity', 'basic', 'inout'],
  ),
  'scanning.approvals': flag([0, 0, 1, 1, 1, 1, 1, 0, 0]),
  'scanning.display': flag([0, 0, 1, 1, 1, 1, 1, 0, 0]),
  'scanning.displayCustom': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  // Days a scan is kept, applied through `retention_epochs` and clamped to the platform floor.
  'scans.retentionDays': limit([30, 60, 183, 396, 730, 1095, null, 30, 60]),
} as const satisfies Record<string, EntitlementDef>;
