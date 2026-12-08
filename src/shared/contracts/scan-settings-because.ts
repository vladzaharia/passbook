import { z } from 'zod';

/**
 * Why a settings-view value is what it is (DIRECTION §7). Stable codes: the server sends them,
 * the Console reads the words from `SCAN_BECAUSE_COPY` (`src/shared/copy/scan-setup.ts`). Add
 * codes; never rename or remove one.
 */
export const SCAN_BECAUSE = [
  'baseline',
  'device.reported',
  'device.missing',
  'device.unknown',
  'display.reported',
  'plan.included',
  'plan.missing',
  'mode.test',
  'type.staff',
  'type.guest',
  'staff.pins',
  'staff.none',
  'staff.bound_manager',
  'org.forced',
  'level.stricter',
  'help.managers',
  'help.admins',
  'session.recipe',
  'template.codes',
  'admits.templates',
  'admits.event',
  'hours.always',
  'hours.org',
  'hours.event',
  'areas.none',
  'areas.capacity',
  'type.proposed_scanner',
  'type.proposed_operator',
  'type.proposed_guest',
  'approvals.managers',
  'approvals.admins',
  'accepted.none',
] as const;
export const ScanBecauseSchema = z.enum(SCAN_BECAUSE);
export type ScanBecause = z.infer<typeof ScanBecauseSchema>;

/** The level that holds a security value: the strictest one wins, and this names it. */
export const SCAN_HELD_BY = ['org', 'session', 'device', 'template', 'plan', 'staff'] as const;
export const ScanHeldBySchema = z.enum(SCAN_HELD_BY);
export type ScanHeldBy = z.infer<typeof ScanHeldBySchema>;

/** Both optional: an older server sends neither, and a value set by hand carries no `because`. */
export const settingsExplainShape = {
  because: ScanBecauseSchema.optional(),
  heldBy: ScanHeldBySchema.optional(),
};
