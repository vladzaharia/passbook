import { hasContactShape, leaksSecret } from '../../../passkit/template/scan-display/privacy.ts';
import type { ScanRole } from '../../../passkit/types.ts';
import type { ScanIdentifyRow } from '../../../shared/contracts/scan-identify.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { identifyDisclosures, passCurrent } from './feed-identify-titles.ts';
import type { IdentifyRaw } from './repo-identifies.ts';

export const feedRow = (r: IdentifyRaw) => ({
  id: r.id,
  at: r.at,
  kind: 'identify' as const,
  outcome: r.outcome,
  reason: r.reason,
  via: r.via,
  method: r.method,
  passId: passCurrent(r) ? r.pass_id : null,
  templateId: r.template_id,
  scannerId: r.scanner_id,
  scannerName: null,
  usedScanId: r.used_scan_id,
});

/** Names are shown only when plain text: no template syntax, contact data or secret spellings. */
const plain = (value: string | null): string | null =>
  value !== null && !value.includes('{{') && !hasContactShape(value) && !leaksSecret(value, [])
    ? value
    : null;

/** Titles and template names follow the scan history's policy for the pass; a pass without one shows neither. */
export async function consoleRows(
  ctx: ServiceContext,
  rows: IdentifyRaw[],
  role: ScanRole | null,
): Promise<ScanIdentifyRow[]> {
  const disclosures = await identifyDisclosures(ctx, rows, role);
  return rows.map((r) => {
    const found = r.pass_id ? disclosures.get(r.pass_id) : undefined;
    if (!passCurrent(r)) return consoleRow(r, null, false);
    return consoleRow(
      r,
      found?.policy.titleVisible(found.title) ? found.title : null,
      found !== undefined,
    );
  });
}

const consoleRow = (
  r: IdentifyRaw,
  passTitle: string | null,
  authorized: boolean,
): ScanIdentifyRow =>
  ({
    ...feedRow(r),
    scannerName: r.scanner_name,
    passTitle,
    templateName: authorized ? r.template_name : null,
    staffId: r.staff_id,
    staffName: plain(r.staff_name),
    apiKeyId: r.api_key_id,
    helpRequestId: null,
  }) as ScanIdentifyRow;
