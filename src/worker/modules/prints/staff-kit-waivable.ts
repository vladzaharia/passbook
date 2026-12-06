/**
 * The refusals an override waives: the door's `ACCESS_WAIVABLE`, copied so the print stays free of
 * the scan repos (web tests render it). `staff-kit-waivable.test.ts` keeps the two equal.
 */
export const PRINT_WAIVABLE: ReadonlySet<string> = new Set([
  'zone_not_included',
  'outside_hours',
  'guest_expired',
  'not_yet_valid',
]);
