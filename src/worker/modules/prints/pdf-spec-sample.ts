import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';

const SAMPLE_CODES: ReadonlySet<string> = new Set([DEMO_PRINT_CODE, PREVIEW_SCAN_CODE]);

/** A real pass never prints a sample code: a preview or demo code on a real sheet would not open its door. Reads the printed code and the pass's opened scan code. */
export function sampleCodeRefusal(sheet: {
  code: string;
  secrets: { scanCode: string | null };
}): string | undefined {
  const { code, secrets } = sheet;
  return SAMPLE_CODES.has(code) || (secrets.scanCode !== null && SAMPLE_CODES.has(secrets.scanCode))
    ? 'sample:code'
    : undefined;
}
