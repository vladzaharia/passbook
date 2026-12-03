import type { SignatureColumns } from './signature-store.ts';

export interface AcceptanceInsert {
  id: string;
  versionId: string;
  signerRole: 'self' | 'guardian';
  typedName: string;
  minorName: string | null;
  signature: SignatureColumns | null;
}

/** One statement per acceptance; the signature columns go in the same INSERT as the row (K6c). */
export function acceptanceStmts(
  db: D1Database,
  at: {
    orgId: string;
    mode: string;
    passId: string;
    scannerId: string;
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
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      ),
  );
}
