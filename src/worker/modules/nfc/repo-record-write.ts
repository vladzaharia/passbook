import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { JobRow } from './repo-tag-jobs.ts';

export interface Image {
  id: string;
  body: string;
  signature: string;
  expires_at: number;
  audience: string;
  epoch: number;
  catalog_id: string;
  pass_id: string;
  template_id: string;
  tag_id: string;
  tag_ref: string;
  previousId: string | null;
  previousHex: string | null;
  previousChip: string | null;
  previousRef: string | null;
}

// The job must name one exact, assigned carrier. Even a second signed step disqualifies it.
const scope = (alias: string) => `${alias}.org_id={org} AND ${alias}.mode={mode}`;
const selection = `FROM tag_record_issues i
  JOIN tag_record_catalogs catalog ON ${scope('catalog')} AND catalog.id=i.catalog_id AND catalog.approved_at IS NOT NULL
  JOIN tag_record_trust trust ON ${scope('trust')} AND trust.id=catalog.trust_id AND trust.compromised_at IS NULL
    AND trust.profile='basic' AND trust.approved_at IS NOT NULL
  JOIN nfc_tag_jobs j ON j.id=i.job_id AND ${scope('j')}
    AND j.kind='write' AND j.created_by_type='user' AND j.created_by_id=i.actor
    AND j.lock='none' AND j.binding='pass' AND j.target_count=1 AND j.state IN ('active','pending')
  JOIN credential_bindings b ON ${scope('b')} AND b.id=i.binding_id AND b.state='active' AND b.pass_id=j.pass_id
    AND b.assignment_id=i.assignment_id AND b.assignment_generation=i.assignment_generation
    AND b.credential_id=i.credential_id AND b.owner_generation=i.owner_generation
    AND b.credential_generation=i.credential_generation
  JOIN carrier_assignments assignment ON ${scope('assignment')} AND assignment.id=b.assignment_id AND assignment.generation=b.assignment_generation
    AND assignment.carrier_id=b.carrier_id AND assignment.closed_at IS NULL
  JOIN carriers c ON ${scope('c')} AND c.id=b.carrier_id AND c.generation=assignment.generation AND c.profile='basic'
    AND c.custody_state='assigned'
  JOIN carrier_environments e ON ${scope('e')} AND e.id=b.credential_id AND e.carrier_id=c.id
    AND e.system='uid' AND e.state='commissioned'
  JOIN nfc_tags t ON ${scope('t')} AND t.id=e.tag_id AND t.status='active' AND t.lost_at IS NULL
  JOIN passes p ON ${scope('p')} AND p.id=b.pass_id AND p.owner_generation=i.owner_generation
    AND p.credential_generation=i.credential_generation AND p.status='active'
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
    AND p.profile_required=0
  LEFT JOIN tag_record_issues prev ON ${scope('prev')}
    AND prev.binding_id=i.binding_id AND prev.serial=i.serial-1
  LEFT JOIN tag_record_activations old ON ${scope('old')}
    AND old.issue_id=prev.id AND old.job_id=prev.job_id AND old.ended_at IS NULL
  LEFT JOIN tag_record_write_holds source ON ${scope('source')}
    AND source.job_id=old.job_id AND source.issue_id=old.issue_id
  LEFT JOIN nfc_tag_writes w ON ${scope('w')} AND w.id=source.write_id
    AND w.job_id=prev.job_id AND w.tag_id=t.id AND w.tag_ref=t.tag_ref AND w.pass_id=p.id
  WHERE ${scope('i')} AND i.job_id=? AND i.step=1 AND i.state='signed'
    AND t.lock='none' AND (
      (i.serial=1 AND t.ref_hash IS NULL AND t.written_at IS NULL)
      OR (i.serial>1 AND prev.handle=i.handle AND prev.state='signed' AND prev.expires_at<=i.issued_at
        AND prev.assignment_id=i.assignment_id AND prev.assignment_generation=i.assignment_generation
        AND prev.credential_id=i.credential_id AND prev.owner_generation=i.owner_generation
        AND prev.credential_generation=i.credential_generation
        AND w.state='completed' AND w.tier='basic' AND w.lock_applied='none'
        AND w.ref_hash=t.ref_hash AND w.chip=t.chip AND old.activated_at=t.written_at))
    AND i.issued_at<=? AND i.expires_at>? AND assignment.starts_at<=? AND (assignment.ends_at IS NULL OR assignment.ends_at>?)
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE ${scope('tr')} AND tr.pass_id=p.id AND tr.state='pending')
    AND NOT EXISTS (SELECT 1 FROM tag_record_issues other WHERE ${scope('other')} AND other.job_id=i.job_id AND other.step<>1)
    AND NOT EXISTS (SELECT 1 FROM tag_record_catalogs newer WHERE ${scope('newer')} AND newer.trust_id=trust.id
      AND newer.approved_at IS NOT NULL AND newer.issued_at>catalog.issued_at)
    AND NOT EXISTS (SELECT 1 FROM tag_record_trust later WHERE ${scope('later')}
      AND later.audience=trust.audience AND later.profile=trust.profile AND later.epoch>trust.epoch
      AND later.approved_at IS NOT NULL)`;

export function selectedImage(db: D1Database, job: JobRow, now: number) {
  if (job.mode !== 'test' || job.kind !== 'write') return null;
  return first<Image>(
    db,
    `SELECT i.id,i.body,i.signature,i.expires_at,trust.audience,trust.epoch,
    prev.id AS previousId,prev.body||prev.signature AS previousHex,
    w.chip AS previousChip,w.ref_hash AS previousRef,
    i.catalog_id,b.pass_id,p.template_id,t.id AS tag_id,t.tag_ref ${selection.replaceAll('{org}', '?1').replaceAll('{mode}', "'test'")}`,
    [job.orgId, job.id, now, now, now, now],
  );
}

export function stillSelected(job: JobRow, image: Image, now: number) {
  return tenantCheck(
    'lineage',
    `EXISTS (SELECT 1 ${selection} AND j.state='active' AND i.id=? AND t.id=? AND t.tag_ref=? AND p.template_id=? AND prev.id IS ? AND t.ref_hash IS ?)`,
    [
      job.id,
      now,
      now,
      now,
      now,
      image.id,
      image.tag_id,
      image.tag_ref,
      image.template_id,
      image.previousId,
      image.previousRef,
    ],
  );
}

export function heldImage(db: D1Database, orgId: string, writeId: string) {
  return first<{ id: string; body: string; signature: string | null; activated: number }>(
    db,
    `SELECT i.id,i.body,i.signature, x.issue_id IS NOT NULL AS activated
      FROM tag_record_write_holds h JOIN tag_record_issues i ON i.id=h.issue_id
      LEFT JOIN tag_record_activations x ON x.issue_id=i.id AND x.ended_at IS NULL
      WHERE h.org_id=? AND h.mode='test' AND h.write_id=?`,
    [orgId, writeId],
  );
}
