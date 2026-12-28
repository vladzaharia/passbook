import type { Mode } from '../../../shared/contracts/common.ts';
import { stmt } from '../../platform/db.ts';
import { byIdsInStmt, type Candidate, candidatesOf } from './repo-lookup.ts';

const PAGE = 32;
const MAX_PAGES = 3;

/** The authoritative set, ordered identically at read and commit. The extra row detects exhaustion. */
export function tagSelectionRevision(tag: string, binding: string): string {
  return `(SELECT json_group_array(json_array(id, owner_generation, row_version, credential_generation,
      lifecycle_generation, gate, presence, policy, channels, template_revision))
    FROM (SELECT p.id, p.owner_generation, p.row_version, p.credential_generation, p.lifecycle_generation,
      (SELECT json_group_array(json_array(g.action_id, g.scope, g.count, g.state, g.last_scan_id))
        FROM scan_gates g WHERE g.pass_id = p.id AND g.org_id = p.org_id AND g.mode = p.mode) AS gate,
      (SELECT json_group_array(json_array(s.scope, s.state, s.last_scan_id))
        FROM scan_presence s WHERE s.pass_id = p.id AND s.org_id = p.org_id) AS presence,
      (SELECT c.rules FROM pass_check_in c WHERE c.pass_id = p.id AND c.org_id = p.org_id) AS policy,
      (SELECT json_group_array(json_array(pc.channel, pc.revision))
        FROM pass_channels pc WHERE pc.pass_id = p.id) AS channels,
      (SELECT o.config_revision FROM orgs o WHERE o.id = p.org_id) AS template_revision
      FROM passes p
      WHERE p.org_id = ${tag}.org_id AND p.mode = ${tag}.mode AND p.owner_user_id = ${binding}.user_id
        AND p.deleted_at IS NULL ORDER BY p.id LIMIT ${PAGE * MAX_PAGES + 1}))`;
}

interface PageRow {
  id: string;
  owner_generation: number;
  row_version: number;
}

/** Narrow keyset read. A pass binding has one row; a user binding reaches only its own current passes. */
function refs(orgId: string, mode: Mode, ref: string, after: string, limit: number) {
  return {
    sql: `SELECT p.id FROM nfc_tags t
      JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
      JOIN passes p ON p.org_id = t.org_id AND p.mode = t.mode AND p.deleted_at IS NULL
        AND (b.scope = 'pass' AND p.id = b.pass_id OR b.scope = 'user' AND p.owner_user_id = b.user_id)
      WHERE t.org_id = ? AND t.mode = ? AND t.tag_ref = ? AND t.status = 'active' AND t.lost_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM carrier_environments e WHERE e.tag_id=t.id)
        AND p.id > ?
      UNION ALL
      SELECT b.pass_id FROM nfc_tags t
      JOIN carrier_environments e ON e.tag_id=t.id AND e.system='uid'
      JOIN credential_bindings b ON b.credential_id=e.id AND b.state='active'
      WHERE t.org_id = ? AND t.mode = ? AND t.tag_ref = ? AND t.mode='test' AND t.system='uid'
        AND t.status='active' AND t.lost_at IS NULL AND b.pass_id > ?
      ORDER BY 1 LIMIT ${limit}`,
    params: [orgId, mode, ref, after, orgId, mode, ref, after],
  };
}

export function tagCandidatesStmt(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
  after = '',
) {
  const ids = refs(orgId, mode, ref, after, PAGE + 1);
  return stmt(
    db,
    `SELECT id, owner_generation, row_version FROM passes
    WHERE org_id = ? AND mode = ? AND id IN (${ids.sql}) ORDER BY id`,
    [orgId, mode, ...ids.params],
  );
}

export function tagDetailsStmt(db: D1Database, orgId: string, mode: Mode, ref: string, after = '') {
  return byIdsInStmt(db, orgId, mode, refs(orgId, mode, ref, after, PAGE), 'p.id', PAGE);
}

interface Selection {
  id: string;
  bindingId: string;
  revision: string | null;
}

function currentSelection(db: D1Database, orgId: string, mode: Mode, tag: Selection) {
  return stmt(
    db,
    `SELECT CASE WHEN b.scope = 'user' THEN ${tagSelectionRevision('t', 'b')} END AS revision
    FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
    WHERE t.org_id = ? AND t.mode = ? AND t.id = ? AND b.id = ?
      AND t.status = 'active' AND t.lost_at IS NULL
      AND (b.scope = 'pass' OR EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id AND u.status = 'active'))`,
    [orgId, mode, tag.id, tag.bindingId],
  );
}

/** Never choose from a partial page or across a changed snapshot. No proof is read or spent here. */
export async function loadTagCandidates(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
  tag: Selection,
  firstPage: D1Result | undefined,
  firstDetails: D1Result | undefined,
): Promise<Candidate[] | null> {
  const candidates: Candidate[] = [];
  let rows = (firstPage?.results ?? []) as PageRow[];
  let details = firstDetails;
  for (let page = 0; page < MAX_PAGES; page++) {
    const current = rows.slice(0, PAGE);
    const found = candidatesOf(details);
    if (
      found.length !== current.length ||
      found.some(
        ({ pass }, i) =>
          pass.id !== current[i]?.id ||
          pass.ownerGeneration !== current[i]?.owner_generation ||
          pass.rowVersion !== current[i]?.row_version,
      )
    )
      return null;
    candidates.push(...found);
    if (rows.length <= PAGE) return candidates;
    const last = current.at(-1);
    if (!last || page + 1 === MAX_PAGES) return null;
    const [check, next, nextDetails] = await db.batch([
      currentSelection(db, orgId, mode, tag),
      tagCandidatesStmt(db, orgId, mode, ref, last.id),
      tagDetailsStmt(db, orgId, mode, ref, last.id),
    ]);
    const selected = check?.results[0] as { revision: string } | undefined;
    if (selected?.revision !== tag.revision) return null;
    rows = (next?.results ?? []) as PageRow[];
    if (rows.length === 0) return null;
    details = nextDetails;
  }
  return null;
}
