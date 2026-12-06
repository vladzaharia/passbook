import { tenantCheck } from '../../platform/authority-cond.ts';

/** The §4.1 cap, inside the grant that writes the audit row, so parallel starts cannot both pass it. */
export const capCheck = (jobId: string, ref: string, cap: number) =>
  tenantCheck(
    'retention',
    `(SELECT COUNT(DISTINCT w.tag_ref) FROM nfc_tag_writes w
      WHERE w.org_id = {org} AND w.mode = {mode} AND w.job_id = ? AND w.tag_ref <> ?
        AND EXISTS (SELECT 1 FROM audit_log al WHERE al.org_id = {org} AND al.target_id = w.id
          AND al.action = 'tag.password.opened' AND json_extract(al.detail, '$.source') = 'retained')) < ?`,
    [jobId, ref, cap],
  );
