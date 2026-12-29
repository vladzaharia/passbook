import { first } from '../../platform/db.ts';
import { approvedRecordPolicy } from '../credential-offline/repo-catalog-lineage.ts';
import { eligibleRecordPass, recordGates } from '../credential-offline/repo-record-rules.ts';
import type { ScanActor } from './actor.ts';

export async function issued(
  db: D1Database,
  actor: ScanActor,
  id: string,
  policyDigest: string,
  now: number,
  clientTs: number,
  gateScopes: string[] = [],
) {
  return first<{
    binding_id: string;
    tag_ref: string;
    ref_hash: string;
    template_version: string;
    personalization: string;
    gate_scopes: string;
    exposure: number;
    template_id: string;
    signature: string;
    body: string;
  }>(
    db,
    `SELECT i.binding_id, t.tag_ref, t.ref_hash, p.template_id, p.template_version, p.personalization, i.signature, i.body,
      ${recordGates}, EXISTS(SELECT 1 FROM tag_record_exposures x WHERE x.issue_id=i.id) AS exposure FROM tag_record_issues i
    ${approvedRecordPolicy('issue')}
    JOIN tag_record_activations x ON x.issue_id=i.id AND x.org_id=i.org_id AND x.mode=i.mode
      AND x.job_id=i.job_id AND x.activated_at<=? AND x.ended_at IS NULL
    JOIN credential_bindings b ON b.id = i.binding_id AND b.org_id=i.org_id AND b.mode=i.mode
      AND b.assignment_id=i.assignment_id AND b.credential_id=i.credential_id
      AND b.assignment_generation=i.assignment_generation AND b.owner_generation=i.owner_generation
      AND b.credential_generation=i.credential_generation
    JOIN carrier_assignments a ON a.id = b.assignment_id AND a.generation=i.assignment_generation
      AND a.starts_at<=? AND a.carrier_id=b.carrier_id
    JOIN carriers k ON k.id = b.carrier_id AND k.generation=a.generation AND k.profile='basic'
    JOIN carrier_environments e ON e.id = b.credential_id AND e.carrier_id=k.id AND e.system='uid'
    JOIN nfc_tags t ON t.id = e.tag_id JOIN passes p ON p.id = b.pass_id
    WHERE i.org_id = ? AND i.mode = 'test' AND i.id = ? AND i.state = 'signed'
      AND catalog.digest = ? AND i.expires_at > ? AND b.state = 'active' AND a.closed_at IS NULL
      AND (a.ends_at IS NULL OR a.ends_at > ?) AND k.custody_state = 'assigned'
      AND e.state = 'commissioned' AND t.status = 'active' AND t.lost_at IS NULL
      AND p.org_id=i.org_id AND p.mode=i.mode AND p.profile_required=0
      AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
      AND p.test_data_quarantined = 0 AND p.owner_generation = i.owner_generation
      AND p.credential_generation = i.credential_generation
      AND ${eligibleRecordPass}
      AND NOT EXISTS (SELECT 1 FROM tag_record_issues later WHERE later.org_id=i.org_id
        AND later.mode=i.mode AND later.binding_id=i.binding_id AND later.serial>i.serial)
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id = p.id AND tr.state = 'pending')`,
    [JSON.stringify(gateScopes), clientTs, clientTs, actor.orgId, id, policyDigest, now, now],
  );
}
