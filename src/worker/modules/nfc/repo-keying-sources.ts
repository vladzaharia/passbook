import type { Mode } from '../../../shared/contracts/common.ts';
import type { TagWriteSource } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { first } from '../../platform/db.ts';
import { parseCaps } from './repo-tag-devices.ts';

/** The tag sources this scanner reported, fresh within `staleMs`, or none. */
export async function reportedSources(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  since: number,
): Promise<TagWriteSource[]> {
  const r = await first<{ caps_json: string | null }>(
    db,
    'SELECT caps_json FROM nfc_tag_device_caps WHERE scanner_id = ? AND org_id = ? AND mode = ? AND reported_at > ?',
    [scannerId, orgId, mode, since],
  );
  return parseCaps(r?.caps_json ?? null)?.sources ?? [];
}
