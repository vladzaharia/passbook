import { CANDIDATE_LIMIT } from '../../../shared/contracts/credential-roster.ts';
import { all, first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';
import type { RosterRow } from '../scan/repo-roster.ts';
import type { SealRow } from '../scan/repo-tag-import.ts';

interface RosterKeyRow extends SealRow {
  kid: number;
  valid_until: number;
}

export const rosterKey = (db: D1Database, orgId: string, purpose: 'seal' | 'roster', at: number) =>
  first<RosterKeyRow>(
    db,
    `SELECT * FROM scan_tag_seal_keys WHERE org_id = ? AND mode = 'test'
     AND purpose = ? AND revoked_at IS NULL AND valid_from <= ? AND valid_until > ?
     ORDER BY valid_from DESC, kid DESC LIMIT 1`,
    [orgId, purpose, at, at],
  );

export interface Candidate
  extends Pick<
    RosterRow,
    'id' | 'template_id' | 'personalization' | 'pass_codes' | 'template_codes'
  > {
  record_id: string;
  handle: string;
  generation: number;
  expires_at: number;
  primary_pass: number;
}

/** One read for all subjects. Confidential columns are used for filtering and never sent to the reader.
 * An assignment can surface only the same consenting subject's other current beneficiary links.
 * Without a subject (bearer, loan) its one explicitly assigned pass is the entire set. */
export const candidates = (
  db: D1Database,
  actor: ScanActor,
  catalogId: string,
  now: number,
  gateScopes: string[],
) =>
  all<Candidate>(
    db,
    `WITH stock AS (
       SELECT i.id AS record_id,i.handle,i.assignment_generation AS generation,
         min(i.expires_at,coalesce(a.ends_at,i.expires_at)) AS expires_at,b.pass_id,b.subject_id
       FROM tag_record_issues i
       JOIN tag_record_activations x ON x.issue_id=i.id AND x.org_id=i.org_id AND x.mode=i.mode
         AND x.job_id=i.job_id AND x.ended_at IS NULL AND x.activated_at<=?
       JOIN credential_bindings b ON b.id=i.binding_id AND b.org_id=i.org_id AND b.mode=i.mode
         AND b.assignment_id=i.assignment_id AND b.credential_id=i.credential_id
         AND b.assignment_generation=i.assignment_generation AND b.state='active'
       JOIN carrier_assignments a ON a.id=i.assignment_id AND a.closed_at IS NULL
         AND a.generation=i.assignment_generation AND a.starts_at<=? AND (a.ends_at IS NULL OR a.ends_at>?)
       JOIN carriers c ON c.id=b.carrier_id AND c.custody_state='assigned' AND c.generation=a.generation
       JOIN carrier_environments e ON e.id=i.credential_id AND e.state='commissioned'
       JOIN nfc_tags t ON t.id=e.tag_id AND t.status='active' AND t.lost_at IS NULL
       JOIN passes base ON base.id=b.pass_id AND base.owner_generation=i.owner_generation
         AND base.credential_generation=i.credential_generation AND base.status='active'
         AND base.deleted_at IS NULL AND base.removed_at IS NULL AND base.test_data_quarantined=0
       WHERE i.org_id=? AND i.mode='test' AND i.catalog_id=? AND i.state='signed' AND i.expires_at>?
         AND base.profile_required=0
         AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=base.id AND tr.state='pending')
         AND NOT EXISTS (SELECT 1 FROM tag_record_issues later WHERE later.org_id=i.org_id AND later.mode=i.mode
           AND later.binding_id=i.binding_id AND later.serial>i.serial)
     ), targets AS (
       SELECT record_id,handle,generation,expires_at,pass_id,1 AS primary_pass FROM stock
       UNION ALL
       SELECT s.record_id,s.handle,s.generation,s.expires_at,r.pass_id,0 FROM stock s
       JOIN profile_relationships r ON r.subject_id=s.subject_id AND r.ended_at IS NULL
       JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
       JOIN passes linked ON linked.id=r.pass_id AND linked.owner_generation=r.owner_generation
       WHERE r.org_id=? AND r.mode='test' AND r.pass_id<>s.pass_id
     )
     SELECT targets.*,p.id,p.template_id,p.personalization,
       json_extract(tv.manifest,'$.scan.acceptedCodes') AS template_codes,
       (SELECT json_extract(ci.rules,'$.acceptedCodes') FROM pass_check_in ci WHERE ci.pass_id=p.id) AS pass_codes
     FROM targets JOIN passes p ON p.id=targets.pass_id
       JOIN template_versions tv ON tv.template_id=p.template_id AND tv.version=p.template_version
     WHERE p.org_id=? AND p.mode='test' AND p.profile_required=0 AND p.status='active' AND p.removed_at IS NULL
       AND p.deleted_at IS NULL AND p.test_data_quarantined=0
       AND NOT EXISTS(SELECT 1 FROM admission_allocations unit WHERE unit.pass_id=p.id AND unit.state='active')
       AND p.template_id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
       AND NOT EXISTS(SELECT 1 FROM scan_gates g WHERE g.pass_id=p.id AND g.kind='check_in'
         AND g.state IN ('in','used') AND g.scope IN (SELECT value FROM json_each(?)))
     ORDER BY record_id,primary_pass DESC,p.id LIMIT ?`,
    [
      now,
      now,
      now,
      actor.orgId,
      catalogId,
      now,
      actor.orgId,
      actor.orgId,
      JSON.stringify(actor.templateIds),
      JSON.stringify(gateScopes),
      CANDIDATE_LIMIT + 1,
    ],
  );
