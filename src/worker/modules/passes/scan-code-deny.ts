import { atRest, SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';

/**
 * The value a print refuses to place for a pass's scan code: the sentinel that stands for it in the stored
 * pass JSON, or the column itself while the stored JSON holds the code.
 */
export function scanCodeDenyValue(pass: { scanCode: string | null }): string | null {
  return atRest.redact ? SCAN_CODE_SENTINEL : pass.scanCode;
}
