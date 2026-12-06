import { periodFor } from '../../shared/rolling-code.ts';
import type { TemplateManifest } from '../types.ts';
import { isRecord } from './manifest-schema.ts';
import type { Report } from './scan-actions.ts';
import { barcodeIsScanCode } from './scan-code-barcode.ts';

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

/** The shared scan-code rule, judged on the message alone: a baked card's altText reads an input and a rolling code leaves it be. */
export function messageIsScanCode(manifest: TemplateManifest): boolean {
  const bindings = (manifest.bindings ?? []).filter(
    (b) => !('barcode' in b.to && b.to.prop === 'altText'),
  );
  return barcodeIsScanCode({ ...manifest, bindings });
}

/** The setting as a resolved template carries it, or undefined when the pass does not roll. */
export function rollingOf(manifest: TemplateManifest): ScanRolling | undefined {
  const rolling: unknown = manifest.scan?.rolling;
  return isRecord(rolling) && allowedInterval(rolling.interval)
    ? { interval: rolling.interval }
    : undefined;
}

const SCAN_CODE_REF = /pass\.scanCode/;

/** A rolling pass keeps `{{pass.scanCode}}` to the barcode message: anywhere else it would show the static code. */
function staticCodeBoundElsewhere(manifest: TemplateManifest): boolean {
  const bindings = (manifest.bindings ?? []).some(
    (b) =>
      SCAN_CODE_REF.test(JSON.stringify(b.value ?? '')) &&
      !('barcode' in b.to && b.to.prop === 'message'),
  );
  return bindings || SCAN_CODE_REF.test(JSON.stringify(manifest.display ?? ''));
}

export function rollingIssues(manifest: TemplateManifest, rolling: unknown, error: Report): void {
  if (!isRecord(rolling)) {
    error('SCAN_ROLLING', 'rolling must be an object.', 'scan.rolling');
    return;
  }
  for (const key of Object.keys(rolling))
    if (key !== 'interval' && !(key === 'createdScan' && rolling[key] === true))
      error('SCAN_ROLLING', `rolling.${key} is not a rolling setting.`, `scan.rolling.${key}`);
  if (!allowedInterval(rolling.interval))
    error(
      'SCAN_ROLLING_INTERVAL',
      'rolling.interval is 60, 300, 600 or 1800 seconds.',
      'scan.rolling.interval',
    );
  if (!messageIsScanCode(manifest))
    error(
      'SCAN_ROLLING_BARCODE',
      'A rolling code replaces the scan code barcode, and this template has none.',
      'scan.rolling',
    );
  if (staticCodeBoundElsewhere(manifest))
    error(
      'SCAN_ROLLING_STATIC_BOUND',
      'A rolling pass may use the scan code only in the barcode message.',
      'scan.rolling',
    );
}
