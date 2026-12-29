import { all } from '../../platform/db.ts';
import { approvedRecordPolicy } from './repo-catalog-lineage.ts';

/** No identity or tag identifier leaves this query. The reader gets only the signed policy. */
export interface RecordRules {
  template_id: string;
  template_version: string;
  type_id: string | null;
  rules: string | null;
  profile_required: number;
}

export const POLICY_LIMIT = 256;

/** A card without a subject list cannot express an exception to the catalog for one pass. */
export function recordRules(
  db: D1Database,
  orgId: string,
  catalogId: string,
  now: number,
  issueId?: string,
) {
  const parameters: (string | number)[] = [orgId, catalogId, now];
  if (issueId !== undefined) parameters.push(issueId);
  return all<RecordRules>(
    db,
    `SELECT DISTINCT p.template_id,p.template_version,t.type_id,ci.rules,p.profile_required
     FROM tag_record_issues i
     ${approvedRecordPolicy('issue')}
     JOIN credential_bindings b ON b.id=i.binding_id AND b.org_id=i.org_id AND b.mode=i.mode
     JOIN carrier_environments e ON e.id=i.credential_id AND e.org_id=i.org_id AND e.mode=i.mode
     JOIN nfc_tags t ON t.id=e.tag_id AND t.org_id=i.org_id AND t.mode=i.mode
     JOIN passes p ON p.id=b.pass_id AND p.org_id=i.org_id AND p.mode=i.mode
     LEFT JOIN pass_check_in ci ON ci.org_id=p.org_id AND ci.pass_id=p.id
     WHERE i.org_id=? AND i.mode='test' AND catalog.id=? AND i.state='signed'
       AND i.expires_at>?${issueId === undefined ? '' : ' AND i.id=?'} LIMIT ?`,
    [...parameters, POLICY_LIMIT + 1],
  );
}

/** Alias p is the selected pass. Allocated units never authorize a compact record. */
export const eligibleRecordPass = `NOT EXISTS(SELECT 1 FROM admission_allocations unit WHERE unit.pass_id=p.id AND unit.state='active')`;

/** Resolve the admitting event before applying the gate. Never send this projection to the reader. */
export const recordGates = `(SELECT json_group_array(DISTINCT g.scope) FROM scan_gates g
  WHERE g.pass_id=p.id AND g.org_id=p.org_id AND g.mode=p.mode AND g.kind='check_in'
    AND g.state IN ('in','used') AND g.scope IN (SELECT value FROM json_each(?))) AS gate_scopes`;
