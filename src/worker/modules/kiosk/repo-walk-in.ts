import { first } from '../../platform/db.ts';
import type { SignatureColumns } from './signature-store.ts';

export interface AcceptanceInsert {
  id: string;
  versionId: string;
  signerRole: 'self' | 'guardian';
  typedName: string;
  minorName: string | null;
  signature: SignatureColumns | null;
}

/**
 * One statement per acceptance; the signature columns go in the same INSERT as the row (K6c). A check the sweep
 * closed for any reason but 'complete' refuses the row, so a late replay cannot land beside a void.
 */
export function acceptanceStmts(
  db: D1Database,
  at: {
    orgId: string;
    mode: string;
    passId: string;
    scannerId: string;
    key: string;
    acceptedAt: number;
    retentionDays: number | null;
  },
  rows: readonly AcceptanceInsert[],
): D1PreparedStatement[] {
  return rows.map((r) =>
    db
      .prepare(
        `INSERT INTO scan_agreement_acceptances
           (id, org_id, mode, pass_id, version_id, accepted_at, scanner_id, signer_role, typed_name, minor_name,
            signature_key, signature_object, kek_version, wrapped_dek, iv, signature_retention_days)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM kiosk_walk_in_checks
                             WHERE org_id = ? AND scanner_id = ? AND idempotency_key = ?
                               AND closed_reason IS NOT NULL AND closed_reason <> 'complete')`,
      )
      .bind(
        r.id,
        at.orgId,
        at.mode,
        at.passId,
        r.versionId,
        at.acceptedAt,
        at.scannerId,
        r.signerRole,
        r.typedName,
        r.minorName,
        r.signature?.signatureKey ?? null,
        r.signature?.object ?? null,
        r.signature?.kekVersion ?? null,
        r.signature?.wrappedDek ?? null,
        r.signature?.iv ?? null,
        r.signature ? at.retentionDays : null,
        at.orgId,
        at.scannerId,
        at.key,
      ),
  );
}

/** True when an earlier attempt already stored this pass's acceptances (its batch is all-or-nothing). */
export async function hasAcceptances(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    'SELECT id FROM scan_agreement_acceptances WHERE org_id = ? AND pass_id = ? LIMIT 1',
    [orgId, passId],
  );
  return row !== null;
}

/** A walk-in check-in already written for the pass: a re-run after a lost answer is settled, not refused. */
export async function hasWalkInCheckIn(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    "SELECT id FROM scans WHERE org_id = ? AND pass_id = ? AND via = 'kiosk_walk_in' AND outcome = 'ok' LIMIT 1",
    [orgId, passId],
  );
  return row !== null;
}
