import { all, first } from '../../platform/db.ts';
import type { SignatureEnvelope } from '../kiosk/signature-store.ts';
import type { Mode } from './repo.ts';

export interface AcceptanceRow {
  id: string;
  agreementId: string;
  versionId: string;
  version: number;
  kind: 'agreement' | 'waiver';
  title: string;
  acceptedAt: number;
  signerRole: 'self' | 'guardian';
  typedName: string;
  minorName: string | null;
  hasSignature: boolean;
  current: boolean;
}

interface Raw {
  id: string;
  agreement_id: string;
  version_id: string;
  version: number;
  kind: AcceptanceRow['kind'];
  title: string;
  accepted_at: number;
  signer_role: AcceptanceRow['signerRole'];
  typed_name: string;
  minor_name: string | null;
  has_signature: number;
  is_current: number;
}

/** A pass's acceptances, newest first. The signature key never leaves the repo: only whether one is held. */
export async function acceptancesOfPass(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
  limit: number,
): Promise<AcceptanceRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT c.id, v.agreement_id, c.version_id, v.version, a.kind, v.title, c.accepted_at,
            c.signer_role, c.typed_name, c.minor_name,
            (c.signature_key IS NOT NULL AND c.signature_deleted_at IS NULL) AS has_signature,
            NOT EXISTS (SELECT 1 FROM scan_agreement_versions x
              WHERE x.agreement_id = v.agreement_id AND x.published_at IS NOT NULL
                AND x.version > v.version AND x.requires_reaccept = 1) AS is_current
       FROM scan_agreement_acceptances c
       JOIN scan_agreement_versions v ON v.id = c.version_id AND v.org_id = c.org_id
       JOIN scan_agreements a ON a.id = v.agreement_id AND a.org_id = c.org_id
      WHERE c.pass_id = ? AND c.org_id = ? AND c.mode = ?
      ORDER BY c.accepted_at DESC, c.id DESC LIMIT ?`,
    [passId, orgId, mode, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    agreementId: r.agreement_id,
    versionId: r.version_id,
    version: r.version,
    kind: r.kind,
    title: r.title,
    acceptedAt: r.accepted_at,
    signerRole: r.signer_role,
    typedName: r.typed_name,
    minorName: r.minor_name,
    hasSignature: r.has_signature === 1,
    current: r.is_current === 1,
  }));
}

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

/** The envelope of the held signature of one acceptance of this pass; null when none is held, it was deleted, or it has no envelope. */
export async function liveSignatureEnvelope(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
  acceptanceId: string,
): Promise<SignatureEnvelope | null> {
  const row = await first<{
    signature_object: string | null;
    kek_version: number;
    wrapped_dek: unknown;
    iv: unknown;
  }>(
    db,
    `SELECT signature_object, kek_version, wrapped_dek, iv FROM scan_agreement_acceptances
      WHERE id = ? AND pass_id = ? AND org_id = ? AND mode = ?
        AND signature_key IS NOT NULL AND signature_deleted_at IS NULL
        AND signature_object IS NOT NULL AND kek_version IS NOT NULL AND wrapped_dek IS NOT NULL AND iv IS NOT NULL`,
    [acceptanceId, passId, orgId, mode],
  );
  return row
    ? {
        object: row.signature_object as string,
        kekVersion: row.kek_version,
        wrappedDek: bytes(row.wrapped_dek),
        iv: bytes(row.iv),
      }
    : null;
}
