import { jobGrant } from '../../platform/authority.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { SOURCE_VERSION_COLUMNS, type SourceVersionRow } from './repo-account-source.ts';
import { CREDENTIAL_TABLES } from './repo-credentials.ts';

/** Signer-referenced Google versions, of every credential or one, in id order; the caller decrypts to find copies. */
export function signerVersionsWithCopy(
  db: D1Database,
  after: string,
  limit: number,
  credentialId: string | null = null,
): Promise<SourceVersionRow[]> {
  const one = credentialId === null ? '' : 'AND v.credential_id = ?';
  return all<SourceVersionRow>(
    db,
    `SELECT ${SOURCE_VERSION_COLUMNS} FROM wallet_credential_versions v
     JOIN wallet_credentials c ON c.id = v.credential_id
     WHERE v.signer_ref IS NOT NULL AND c.provider = 'google' AND v.id > ? ${one}
     ORDER BY v.id LIMIT ?`,
    credentialId === null ? [after, limit] : [after, credentialId, limit],
  );
}

/**
 * Reseals a signer-referenced version in place, in the sa_fanout job grant of its credential's org (or the
 * platform's). The version trigger allows only a smaller reseal of a signer-referenced row.
 */
export async function resealSignerVersion(
  ctx: ServiceContext,
  row: SourceVersionRow,
  envelope: Envelope,
): Promise<boolean> {
  const orgId = row.credential_org_id;
  const g = jobGrant(ctx, {
    purpose: orgId === null ? 'platform.job.wallet.sa_fanout' : 'org_mode.job.wallet.sa_fanout',
    job: 'wallet-sa-fanout',
    ...(orgId === null ? {} : { orgId, mode: row.mode }),
    tables: CREDENTIAL_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });
  // A version has no org column; its credential carries the tenant.
  g.joined('wallet_credential_versions', {
    via: 'credential_id',
    set: {
      kek_version: envelope.kekVersion,
      iv: envelope.iv,
      wrapped_dek: envelope.wrappedDek,
      ciphertext: envelope.ciphertext,
    },
    where: { id: row.version_id, kek_version: row.kek_version },
    require: 'one',
  });
  await g.commit();
  return true;
}
