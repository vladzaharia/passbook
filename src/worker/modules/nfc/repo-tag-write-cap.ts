import { tenantCheck } from '../../platform/authority-cond.ts';

/** The §4.1 cap on tags still open (a completed tag no longer counts), inside the grant that writes the audit row, so parallel starts cannot both pass it. */
export const capCheck = (jobId: string, ref: string, cap: number) =>
  tenantCheck(
    'retention',
    `(SELECT COUNT(DISTINCT w.tag_ref) FROM nfc_tag_writes w
      WHERE w.org_id = {org} AND w.mode = {mode} AND w.job_id = ? AND w.tag_ref <> ?
        AND EXISTS (SELECT 1 FROM audit_log al WHERE al.org_id = {org} AND al.target_id = w.id
          AND al.action = 'tag.password.opened' AND json_extract(al.detail, '$.source') = 'retained')
        AND NOT EXISTS (SELECT 1 FROM nfc_tag_writes c WHERE c.org_id = {org} AND c.mode = {mode} AND c.job_id = w.job_id
          AND c.tag_ref = w.tag_ref AND c.state = 'completed')) < ?`,
    [jobId, ref, cap],
  );
