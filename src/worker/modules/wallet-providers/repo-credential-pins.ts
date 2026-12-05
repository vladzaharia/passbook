import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * Warn when a credential is revoked while instances not yet retired still carry an operation
 * pinned to one of its versions: their retirement depends on that version working at the provider.
 * Revoking stays possible, since a leaked credential must be revocable at once.
 */
export async function warnUnretiredCredentialPins(
  ctx: ServiceContext,
  credentialId: string,
): Promise<void> {
  const row = await first<{ n: number; org_id: string }>(
    ctx.env.DB,
    `SELECT COUNT(*) AS n, c.org_id AS org_id FROM wallet_provider_instances i
    JOIN wallet_provider_instance_operations o ON o.id = i.desired_operation_id
    JOIN wallet_credential_versions v ON v.id = o.credential_version_id
    JOIN wallet_credentials c ON c.id = v.credential_id
    WHERE v.credential_id = ? AND i.lifecycle NOT IN ('retired', 'revoked')`,
    [credentialId],
  );
  if (row && row.n > 0)
    ctx.log.warn('wallet.credential_revoked_with_pins', {
      code: 'WALLET_CREDENTIAL_REVOKED_WITH_PINS',
      orgId: row.org_id,
      credentialId,
      count: row.n,
    });
}
