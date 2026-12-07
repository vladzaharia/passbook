import { readScanDisplayWith } from '../../../passkit/template/scan-display/read.ts';
import type { ScanDisplayDoc } from '../../../passkit/template/scan-display/schema.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** A stored screen this build cannot read grants nothing: no panels or notes, the photo held to managers. */
export const UNREADABLE_DISPLAY: ScanDisplayDoc = {
  v: 1,
  photo: { minRole: 'manager' },
  header: {},
  panels: [],
};

/** A stored `scan.display` for the renderer: trimmed where this build cannot read it, logged when it is. */
export function readDisplay(
  ctx: Pick<ServiceContext, 'log'>,
  orgId: string,
  raw: unknown,
): ScanDisplayDoc | undefined {
  if (raw === undefined || raw === null) return undefined;
  const { doc, outcome } = readScanDisplayWith(raw);
  if (outcome !== 'ok')
    ctx.log.warn('scan.display_unreadable', {
      orgId,
      code: outcome === 'trimmed' ? 'SCAN_DISPLAY_TRIMMED' : 'SCAN_DISPLAY_UNREADABLE',
    });
  return doc ?? UNREADABLE_DISPLAY;
}
