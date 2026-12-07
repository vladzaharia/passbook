import type { ScanReason } from '../../../shared/contracts/scan.ts';

/**
 * The refusals an override can lift: the repeat and capacity gates. An entry rule (a pass or kiosk
 * `checkIn` single or daily, a hard limit, a place's own in/out rule) shares these reasons but the
 * scan's act refuses it again whoever approves, so it is never offered.
 */
export const SOFT_REASONS: ReadonlySet<ScanReason> = new Set<ScanReason>([
  'capacity_full',
  'already_done',
  'still_inside',
  'outside_hours',
]);

/** The one place that decides whether a refusal may be overridden; fails closed. */
export const refusalOverridableOf = (
  source: 'gate' | 'entry',
  reason: ScanReason | null,
): boolean => source === 'gate' && reason !== null && SOFT_REASONS.has(reason);
