import { readScanDisplayWith } from '../../../passkit/template/scan-display/read.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The photo role of a stored screen. One this build cannot read, or a `photo` whose role did not survive
 * the read, keeps the photo to managers: a part this build cannot read never opens the gate.
 */
export function photoMinRole(
  ctx: Pick<ServiceContext, 'log'>,
  orgId: string,
  raw: unknown,
): ScanRole {
  if (raw === undefined || raw === null) return 'door';
  const { doc, outcome } = readScanDisplayWith(raw);
  if (outcome !== 'ok')
    ctx.log.warn('scan.display_unreadable', {
      orgId,
      code: doc ? 'SCAN_DISPLAY_TRIMMED' : 'SCAN_DISPLAY_UNREADABLE',
    });
  if (!doc) return 'manager';
  const hadPhoto = (raw as Record<string, unknown>).photo !== undefined;
  return doc.photo?.minRole ?? (hadPhoto ? 'manager' : 'door');
}
