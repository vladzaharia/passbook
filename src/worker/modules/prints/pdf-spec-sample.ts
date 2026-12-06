import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';

const SAMPLE_CODES: ReadonlySet<string> = new Set([DEMO_PRINT_CODE, PREVIEW_SCAN_CODE]);

/** A real pass never prints a sample code: a preview or demo code on a real sheet would not open its door. */
export function sampleCodeRefusal(
  pass: { scanCodeDigest: string | null },
  code: string,
): string | undefined {
  return SAMPLE_CODES.has(code) ||
    (pass.scanCodeDigest !== null && SAMPLE_CODES.has(pass.scanCodeDigest))
    ? 'sample:code'
    : undefined;
}
