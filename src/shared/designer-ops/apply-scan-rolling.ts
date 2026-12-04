import { copy } from '@/shared/designer-ops/apply-pass.ts';
import { type DesignDoc, type Dict, isRecord } from '@/shared/designer-ops/doc.ts';
import { DEFAULT_SCAN_ACTION } from '@/shared/scan-defaults.ts';

/** `scan.rolling.interval` in seconds (badge-login D10). */
export const ROLLING_INTERVALS = [60, 300, 600, 1800] as const;
export type RollingInterval = (typeof ROLLING_INTERVALS)[number];

const isInterval = (v: unknown): v is RollingInterval =>
  (ROLLING_INTERVALS as readonly unknown[]).includes(v);

/** The template's rolling interval, or null when its code does not roll. */
export function rollingInterval(manifest: Dict): RollingInterval | null {
  const scan = isRecord(manifest.scan) ? manifest.scan : {};
  const interval = isRecord(scan.rolling) ? scan.rolling.interval : undefined;
  return isInterval(interval) ? interval : null;
}

/** Sets or (null) removes `scan.rolling`; a new scan block starts with the standard check-in, as Lookup ID does. */
export function setRolling(doc: DesignDoc, interval: RollingInterval | null): DesignDoc {
  if (interval !== null && !isInterval(interval)) return doc;
  const next = copy(doc);
  const scan = isRecord(next.manifest.scan) ? next.manifest.scan : undefined;
  if (interval !== null) {
    next.manifest.scan = { actions: [DEFAULT_SCAN_ACTION], ...scan, rolling: { interval } };
  } else if (scan?.rolling !== undefined) {
    delete scan.rolling;
    next.manifest.scan = scan;
  } else return doc;
  return next;
}
