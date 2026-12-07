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

/** A spare tag is unbound and not yet written in this job, at the moment of the commit (§1.3). */
export const spareCheck = (jobId: string, ref: string, writeId: string) =>
  tenantCheck(
    'release',
    `NOT EXISTS (SELECT 1 FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
        WHERE t.org_id = {org} AND t.mode = {mode} AND t.tag_ref = ?)
      AND NOT EXISTS (SELECT 1 FROM nfc_tag_writes w WHERE w.org_id = {org} AND w.mode = {mode}
        AND w.job_id = ? AND w.tag_ref = ? AND w.state = 'completed' AND w.id <> ?)`,
    [ref, jobId, ref, writeId],
  );

/** A write job takes one tag at a time: no other open hold of the job, checked where the hold is inserted. */
export const oneHoldCheck = (jobId: string, now: number) =>
  tenantCheck(
    'release',
    `NOT EXISTS (SELECT 1 FROM nfc_tag_writes o WHERE o.org_id = {org} AND o.mode = {mode}
      AND o.job_id = ? AND o.state = 'started' AND o.expires_at > ?)`,
    [jobId, now],
  );
