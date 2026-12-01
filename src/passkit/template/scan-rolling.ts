import { periodFor } from '../../shared/rolling-code.ts';
import type { TemplateManifest } from '../types.ts';
import { isRecord, type Report } from './scan-actions.ts';

/** `scan.rolling`: seconds between code changes. Apple (and Samsung until Dynamic QR) refresh no faster than 30 min; `periodFor` applies that floor. */
export interface ScanRolling {
  interval: number;
}

function allowedInterval(value: unknown): value is number {
  if (typeof value !== 'number') return false;
  try {
    periodFor('W', value);
    return true;
  } catch {
    return false;
  }
}

const SCAN_CODE = /\{\{\s*pass\.scanCode\s*\}\}/;

function hasScanCodeBarcode(manifest: TemplateManifest): boolean {
  return (manifest.bindings ?? []).some(
    (b) =>
      'barcode' in b.to &&
      b.to.prop === 'message' &&
      typeof b.value === 'string' &&
      SCAN_CODE.test(b.value),
  );
}

/** The setting as a resolved template carries it, or undefined when the pass does not roll. */
export function rollingOf(manifest: TemplateManifest): ScanRolling | undefined {
  const rolling = (manifest.scan as { rolling?: unknown } | undefined)?.rolling;
  return isRecord(rolling) && allowedInterval(rolling.interval)
    ? { interval: rolling.interval }
    : undefined;
}

export function rollingIssues(manifest: TemplateManifest, rolling: unknown, error: Report): void {
  if (!isRecord(rolling)) {
    error('SCAN_ROLLING', 'rolling must be an object.', 'scan.rolling');
    return;
  }
  for (const key of Object.keys(rolling))
    if (key !== 'interval')
      error('SCAN_ROLLING', `rolling.${key} is not a rolling setting.`, `scan.rolling.${key}`);
  if (!allowedInterval(rolling.interval))
    error(
      'SCAN_ROLLING_INTERVAL',
      'rolling.interval is 60, 300, 600 or 1800 seconds.',
      'scan.rolling.interval',
    );
  if (!hasScanCodeBarcode(manifest))
    error(
      'SCAN_ROLLING_BARCODE',
      'A rolling code replaces the scan code barcode, and this template has none.',
      'scan.rolling',
    );
}
