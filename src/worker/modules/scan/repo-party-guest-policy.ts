import { type Check, rawCheck } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { byIdsInStmt, type Candidate } from './repo-lookup.ts';
import { type Raw, toCandidate } from './repo-lookup-candidate.ts';
import { effectiveReleaseCheck } from './repo-scan-checks.ts';

/** Read the exact rules text with the candidate. An admin can edit it without reissuing a ticket. */
export async function partyGuestCandidates(
  db: D1Database,
  orgId: string,
  mode: 'test' | 'live',
  ids: readonly string[],
) {
  const rows = await byIdsInStmt(
    db,
    orgId,
    mode,
    { sql: 'SELECT value FROM json_each(?)', params: [JSON.stringify(ids)] },
    'p.id',
    2,
  ).all<Raw>();
  return rows.results.map((row) => ({ candidate: toCandidate(row), rules: row.check_in_rules }));
}

interface Snapshot {
  candidate: Candidate;
  rules: string | null;
}

/** A single bound snapshot keeps both tickets within the grant's budget with a sponsor profile check. */
export function guestPolicyChecks(items: Snapshot[]): Check[] {
  const snapshot = items.map(({ candidate, rules }) => ({
    passId: candidate.pass.id,
    rowVersion: candidate.pass.rowVersion,
    version: candidate.pass.version,
    generation: candidate.pass.ownerGeneration,
    connection: candidate.connectionGeneration,
    rules,
  }));
  return [
    tenantCheck(
      'lineage',
      `NOT EXISTS (SELECT 1 FROM json_each(?) expected WHERE NOT EXISTS(
        SELECT 1 FROM passes ticket
        WHERE ticket.org_id={org} AND ticket.mode={mode} AND ticket.id=json_extract(expected.value,'$.passId')
          AND ticket.row_version=json_extract(expected.value,'$.rowVersion')
          AND ticket.version=json_extract(expected.value,'$.version')
          AND ticket.owner_generation=json_extract(expected.value,'$.generation')
          AND (ticket.connection_id IS NULL OR EXISTS (SELECT 1 FROM connections link
            WHERE link.org_id={org} AND link.id=ticket.connection_id AND link.enabled=1
            AND link.generation=json_extract(expected.value,'$.connection')))
          AND (SELECT r.rules FROM pass_check_in r WHERE r.org_id={org} AND r.pass_id=ticket.id)
            IS json_extract(expected.value,'$.rules')))`,
      [JSON.stringify(snapshot)],
    ),
    ...items.map(({ candidate }) =>
      effectiveReleaseCheck(candidate.pass.id, candidate.templateSnapshot?.raw),
    ),
  ];
}

export const expiredGuest = () => rawCheck('lineage', '0');
