import { copy } from '@/shared/designer-ops/apply-pass.ts';
import { type DesignDoc, type Dict, isRecord } from '@/shared/designer-ops/doc.ts';
import { ROLLING_INTERVALS, type RollingInterval } from '@/shared/rolling-code.ts';
import { DEFAULT_SCAN_ACTION } from '@/shared/scan-defaults.ts';

const isInterval = (v: unknown): v is RollingInterval =>
  (ROLLING_INTERVALS as readonly unknown[]).includes(v);

const scanOf = (manifest: Dict): Dict => (isRecord(manifest.scan) ? manifest.scan : {});

/** Whether the template carries `scan.rolling` at all, with an allowed interval or not. */
export function hasRolling(manifest: Dict): boolean {
  return isRecord(scanOf(manifest).rolling);
}

/** The template's rolling interval, or null when its code does not roll or the interval is not allowed. */
export function rollingInterval(manifest: Dict): RollingInterval | null {
  const rolling = scanOf(manifest).rolling;
  const interval = isRecord(rolling) ? rolling.interval : undefined;
  return isInterval(interval) ? interval : null;
}

/** A scan block that holds only the standard check-in a new block starts with. */
const bareCheckIn = (scan: Dict): boolean =>
  Object.keys(scan).every((k) => k === 'actions') &&
  JSON.stringify(scan.actions) === JSON.stringify([DEFAULT_SCAN_ACTION]);

/**
 * Sets or (null) removes `scan.rolling`; a new scan block starts with the standard check-in, as Lookup ID
 * does. `dropScan` on removal also drops a block left as that bare check-in: the caller turned scanning on
 * with Rolling and nothing else changed since.
 */
export function setRolling(
  doc: DesignDoc,
  interval: RollingInterval | null,
  dropScan = false,
): DesignDoc {
  if (interval !== null && !isInterval(interval)) return doc;
  const next = copy(doc);
  const scan = isRecord(next.manifest.scan) ? next.manifest.scan : undefined;
  if (interval !== null) {
    next.manifest.scan = { actions: [DEFAULT_SCAN_ACTION], ...scan, rolling: { interval } };
    return next;
  }
  if (scan?.rolling === undefined) return doc;
  delete scan.rolling;
  if (dropScan && bareCheckIn(scan)) delete next.manifest.scan;
  else next.manifest.scan = scan;
  return next;
}
