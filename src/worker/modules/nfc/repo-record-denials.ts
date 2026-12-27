import type { CredentialOfflineScope } from '../../../shared/contracts/credential-offline.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all } from '../../platform/db.ts';

// Include unresolved signing reservations and uncertain writes throughout their possible lifetime.
const denialScope = `FROM tag_record_issues i
    JOIN tag_record_catalogs c ON c.id = i.catalog_id
    JOIN tag_record_trust t ON t.id = c.trust_id
    JOIN credential_bindings b ON b.id = i.binding_id
    JOIN carrier_assignments ca ON ca.id = i.assignment_id`;
const requiresDenial = `i.expires_at > ? AND (i.state <> 'signed' OR b.state <> 'active' OR ca.closed_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM tag_record_exposures x WHERE x.issue_id=i.id AND NOT EXISTS (
          SELECT 1 FROM tag_record_activations act WHERE act.issue_id=i.id AND act.ended_at IS NULL)
          AND (EXISTS(SELECT 1 FROM tag_record_write_holds held JOIN nfc_tag_writes w ON w.id=held.write_id
            WHERE held.issue_id=i.id AND (w.state IN ('aborted','expired') OR w.expires_at<=?))
            OR EXISTS(SELECT 1 FROM nfc_tag_jobs job WHERE job.id=i.job_id AND job.state IN ('cancelled','expired','failed'))))
        OR t.compromised_at IS NOT NULL OR (ca.ends_at IS NOT NULL AND ca.ends_at <= ?))`;

export async function deniedRecordIds(db: D1Database, scope: CredentialOfflineScope, now: number) {
  const rows = await all<{ id: string }>(
    db,
    `SELECT i.id ${denialScope}
    WHERE i.org_id = ? AND i.mode = 'test' AND t.audience = ? AND t.profile = ? AND t.epoch = ?
      AND ${requiresDenial} ORDER BY i.id`,
    [scope.orgId, scope.audience, scope.profile, scope.epoch, now, now, now],
  );
  return rows.map((row) => row.id);
}

/** A reservation may be quarantined between the issuer's signature and the approval grant. */
export function completeDenials(catalogId: string, now: number) {
  return tenantCheck(
    'stale',
    `NOT EXISTS (SELECT 1 ${denialScope}
    JOIN tag_record_catalogs candidate ON candidate.trust_id=t.id AND candidate.id=?
    WHERE i.org_id={org} AND i.mode={mode} AND ${requiresDenial}
      AND NOT EXISTS (SELECT 1 FROM json_each(candidate.snapshot, '$.denials') d
        WHERE json_extract(d.value,'$.subjectDigest')=i.id
          AND json_extract(d.value,'$.effectiveAt')<=?))`,
    [catalogId, now, now, now, now],
  );
}
