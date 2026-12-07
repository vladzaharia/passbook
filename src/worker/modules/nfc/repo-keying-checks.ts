import { TAG_JOB_STARTS_PER_TAG } from '../../../shared/contracts/nfc-tag-jobs-core.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';

/** Under the cap of keyings of one tag in one job. */
export const keyingsBelowCap = (keyingId: string): Check =>
  tenantCheck(
    'limit',
    `(SELECT COALESCE(SUM(k.attempts), 0) FROM nfc_tag_keying k JOIN nfc_tag_keying r ON r.id = ?
       WHERE k.org_id = {org} AND k.mode = {mode} AND k.job_id = r.job_id AND k.tag_ref = r.tag_ref) < ?`,
    [keyingId, TAG_JOB_STARTS_PER_TAG],
  );

/** No station key is bound to the keyset. */
export const noStationKey = (keysetId: string | null): Check =>
  tenantCheck(
    'config',
    `NOT EXISTS (SELECT 1 FROM api_key_keysets b JOIN api_keys ak ON ak.id = b.key_id
        WHERE ak.org_id = {org} AND b.keyset_id = ?)`,
    [keysetId],
  );
