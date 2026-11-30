import { all } from '../../platform/db.ts';
import type { WalletMode, WalletProvider } from './instance-types.ts';

export interface StrandedRevoke {
  instanceId: string;
  orgId: string;
  mode: WalletMode;
  provider: WalletProvider;
  failures: number;
}

/** Wait before the next re-request, by how many revokes of the instance have failed for good. */
const DELAY_SQL = `CASE failures WHEN 1 THEN 3600000 WHEN 2 THEN 21600000 ELSE 86400000 END`;

/** Revoking instances whose current revoke ended `failed` and whose backoff has passed, oldest first. */
export function listStrandedRevokes(
  db: D1Database,
  now: number,
  limit: number,
): Promise<StrandedRevoke[]> {
  return all(
    db,
    `SELECT instanceId, orgId, mode, provider, failures FROM (
      SELECT i.id AS instanceId, i.org_id AS orgId, i.mode AS mode, i.provider AS provider,
        op.last_result_at AS failedAt,
        (SELECT COUNT(*) FROM wallet_provider_instance_operations f
          WHERE f.instance_id = i.id AND f.kind = 'revoke' AND f.state = 'failed') AS failures
      FROM wallet_provider_instances i
      JOIN wallet_provider_instance_operations op ON op.id = i.desired_operation_id
        AND op.instance_id = i.id
      WHERE i.lifecycle = 'revoking' AND op.kind = 'revoke' AND op.state = 'failed'
        AND op.last_result_at IS NOT NULL)
    WHERE failedAt + ${DELAY_SQL} <= ?
    ORDER BY failedAt, instanceId LIMIT ?`,
    [now, limit],
  );
}
