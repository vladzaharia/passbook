import { run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { putSignature } from './signature-store.ts';

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** An acceptance with its signature object and envelope columns, as the walk-in writer stores them. */
export async function insertSignedAcceptance(
  ctx: ServiceContext,
  row: {
    id: string;
    orgId: string;
    mode?: 'live' | 'test';
    passId: string;
    versionId: string;
    acceptedAt: number;
    scannerId?: string | null;
    png?: Uint8Array;
    retentionDays?: number | null;
  },
): Promise<void> {
  const cols = await putSignature(ctx, {
    orgId: row.orgId,
    acceptanceId: row.id,
    png: row.png ?? PNG,
  });
  await run(
    ctx.env.DB,
    `INSERT INTO scan_agreement_acceptances
       (id, org_id, mode, pass_id, version_id, accepted_at, scanner_id, signer_role, typed_name,
        signature_key, signature_object, kek_version, wrapped_dek, iv, signature_retention_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'self', 'Pat', ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.orgId,
      row.mode ?? 'live',
      row.passId,
      row.versionId,
      row.acceptedAt,
      row.scannerId ?? null,
      cols.signatureKey,
      cols.object,
      cols.kekVersion,
      cols.wrappedDek,
      cols.iv,
      row.retentionDays ?? null,
    ],
  );
}
