import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { approvedRecordPolicy } from '../credential-offline/repo-catalog-lineage.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { tenantPassAuthorityParams, tenantPassAuthoritySql } from '../passes/repo-authority.ts';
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
const assigned = `FROM tag_record_issues i
  ${approvedRecordPolicy('grant')}
  JOIN tag_record_trust trust ON ${scope('trust')} AND trust.id=catalog.trust_id AND trust.compromised_at IS NULL
    AND trust.profile='basic' AND trust.approved_at IS NOT NULL
  JOIN nfc_tag_jobs j ON j.id=i.job_id AND ${scope('j')}
    AND j.compact=1 AND j.kind='write' AND j.created_by_type='user' AND j.created_by_id=i.actor
    AND j.lock='none' AND j.binding='pass' AND j.target_count=1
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
    AND p.profile_required=0`;
const current = `WHERE ${scope('i')} AND i.job_id=? AND i.step=1 AND i.state='signed'
    AND t.lock='none' AND i.issued_at<=? AND i.expires_at>? AND assignment.starts_at<=?
    AND (assignment.ends_at IS NULL OR assignment.ends_at>?)
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE ${scope('tr')} AND tr.pass_id=p.id AND tr.state='pending')
    AND NOT EXISTS (SELECT 1 FROM tag_record_issues other WHERE ${scope('other')} AND other.job_id=i.job_id AND other.step<>1)
    AND NOT EXISTS (SELECT 1 FROM tag_record_trust later WHERE ${scope('later')}
      AND later.audience=trust.audience AND later.profile=trust.profile AND later.epoch>trust.epoch
      AND later.approved_at IS NOT NULL)`;
const selection = `${assigned}
  LEFT JOIN tag_record_issues prev ON ${scope('prev')}
    AND prev.binding_id=i.binding_id AND prev.serial=i.serial-1
  LEFT JOIN tag_record_activations old ON ${scope('old')}
    AND old.issue_id=prev.id AND old.job_id=prev.job_id AND old.ended_at IS NULL
  LEFT JOIN tag_record_write_holds source ON ${scope('source')}
    AND source.job_id=old.job_id AND source.issue_id=old.issue_id
  LEFT JOIN nfc_tag_writes w ON ${scope('w')} AND w.id=source.write_id
    AND w.job_id=prev.job_id AND w.tag_id=t.id AND w.tag_ref=t.tag_ref AND w.pass_id=p.id
  ${current} AND i.catalog_id=catalog.id AND j.state IN ('active','pending') AND (
      (i.serial=1 AND t.ref_hash IS NULL AND t.written_at IS NULL)
      OR (i.serial>1 AND prev.handle=i.handle AND prev.state='signed' AND prev.expires_at<=i.issued_at
        AND prev.assignment_id=i.assignment_id AND prev.assignment_generation=i.assignment_generation
        AND prev.credential_id=i.credential_id AND prev.owner_generation=i.owner_generation
        AND prev.credential_generation=i.credential_generation
        AND w.state='completed' AND w.tier='basic' AND w.lock_applied='none'
        AND w.ref_hash=t.ref_hash AND w.chip=t.chip AND old.activated_at=t.written_at))`;

const testScope = (sql: string) => sql.replaceAll('{org}', '?1').replaceAll('{mode}', "'test'");

/** Only the exact completed write, under both current Console permissions, can disclose an ID. */
export async function activeRecordId(db: D1Database, job: JobRow, a: TenantPassWrite, now: number) {
  if (
    !job.compact ||
    job.state !== 'done' ||
    a.kind !== 'session' ||
    a.mode !== 'test' ||
    a.amr !== 'oidc'
  )
    return undefined;
  const admin = { ...a, capability: 'org:manage' as const };
  const row = await first<{ id: string }>(
    db,
    `SELECT i.id ${testScope(assigned)}
      JOIN tag_record_activations x ON ${testScope(scope('x'))} AND x.issue_id=i.id AND x.job_id=j.id
        AND x.ended_at IS NULL AND x.activated_at=t.written_at
      JOIN tag_record_write_holds h ON ${testScope(scope('h'))} AND h.job_id=j.id AND h.issue_id=i.id
      JOIN nfc_tag_writes w ON ${testScope(scope('w'))} AND w.id=h.write_id AND w.job_id=j.id
        AND w.state='completed' AND w.tag_id=t.id AND w.tag_ref=t.tag_ref AND w.ref_hash=t.ref_hash
        AND w.chip=t.chip AND w.pass_id=p.id AND w.scanner_id=j.scanner_id
      ${testScope(current)} AND j.state='done' AND j.done_count=1 AND x.activated_at<=?
        AND json_extract(catalog.snapshot,'$.expiresAt')>?
        AND NOT EXISTS (SELECT 1 FROM json_each(catalog.snapshot,'$.denials') d
          WHERE json_extract(d.value,'$.subjectDigest')=i.id)
        AND ${tenantPassAuthoritySql(a, 'p')} AND ${tenantPassAuthoritySql(admin, 'p')}`,
    [
      job.orgId,
      job.id,
      now,
      now,
      now,
      now,
      now,
      now,
      ...tenantPassAuthorityParams(a, now),
      ...tenantPassAuthorityParams(admin, now),
    ],
  );
  return row?.id;
}

export function selectedImage(db: D1Database, job: JobRow, now: number) {
  if (!job.compact || job.mode !== 'test' || job.kind !== 'write') return null;
  return first<Image>(
    db,
    `SELECT i.id,i.body,i.signature,i.expires_at,trust.audience,trust.epoch,
    prev.id AS previousId,prev.body||prev.signature AS previousHex,
    w.chip AS previousChip,w.ref_hash AS previousRef,
    i.catalog_id,b.pass_id,p.template_id,t.id AS tag_id,t.tag_ref ${testScope(selection)}`,
    [job.orgId, job.id, now, now, now, now],
  );
}

export function stillSelected(
  job: JobRow,
  image: Image,
  now: number,
  state: 'active' | 'pending' = 'active',
) {
  return tenantCheck(
    'lineage',
    `EXISTS (SELECT 1 ${selection} AND j.state=? AND i.id=? AND t.id=? AND t.tag_ref=? AND p.template_id=? AND prev.id IS ? AND t.ref_hash IS ?)`,
    [
      job.id,
      now,
      now,
      now,
      now,
      state,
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
