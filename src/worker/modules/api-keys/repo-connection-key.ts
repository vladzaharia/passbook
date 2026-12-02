import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { all } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { capabilityChecks, keyScope, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ApiKeyAuthority } from './access.ts';
import { keyInsert } from './repo-key-insert.ts';
import type { ApiKeyRow } from './repo-row.ts';

export type TenantKeyAuthority = Exclude<ApiKeyAuthority, { kind: 'platform' }>;

/** The connection's keys that are not revoked: the one a new key replaces (a retiring one too). */
export const openConnectionKeys = async (db: D1Database, connectionId: string) =>
  (
    await all<{ key_id: string }>(
      db,
      `SELECT b.key_id FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
       WHERE b.connection_id = ? AND k.revoked_at IS NULL ORDER BY b.created_at, b.key_id`,
      [connectionId],
    )
  ).map((row) => row.key_id);

/**
 * Mints a connection's key under `org_mode.api_key.connection`, in one batch: the key, its binding, the end of the
 * connection's previous keys and the owned endpoints back to `active` (a reconnect). The key takes no `api.keys` slot.
 * A session needs `integrations:manage`; a key needs `connections:write` (the route) and `api-keys:write` (here).
 */
export async function insertConnectionKey(
  ctx: ServiceContext,
  key: ApiKeyRow,
  authority: TenantKeyAuthority,
  audit: AuditEntry,
  connectionId: string,
  previous: readonly string[],
): Promise<void> {
  const byKey = authority.kind === 'api_key';
  if (
    key.org_id !== authority.orgId ||
    key.mode !== authority.mode ||
    key.kind !== 'service' ||
    key.parent_key_id !== null ||
    key.rotated_from !== null ||
    key.scopes !== '["zapier:hooks"]' ||
    key.created_by_key !== (byKey ? authority.keyId : null) ||
    (!byKey && authority.capability !== 'integrations:manage')
  )
    throw new ForbiddenError();
  const g = grant(ctx, {
    purpose: 'org_mode.api_key.connection',
    principal: tenantPrincipal(authority),
    target: key.id,
    checks: [
      ...capabilityChecks(authority),
      ...(byKey ? [keyScope(authority.keyId, 'api-keys:write')] : []),
      exactlyOne('connections', { id: connectionId, connector_type: 'zapier' }),
    ],
    codes: { lineage: 'CONNECTION_NOT_FOUND' },
  });
  const { columns, values } = keyInsert(key);
  g.insertSelect('api_keys', ['id', ...columns], [key.id, ...values]);
  g.insertJoined('api_key_connections', {
    parents: { key_id: key.id, connection_id: connectionId },
    columns: ['created_at'],
    values: [key.created_at],
  });
  for (const id of previous)
    g.update('api_keys', {
      set: { revoked_at: key.created_at },
      where: { id, revoked_at: null },
      require: 'one',
    });
  g.update('webhook_endpoints', {
    set: {
      status: 'active',
      disabled_at: null,
      consecutive_failures: 0,
      failing_since: null,
      updated_at: key.created_at,
    },
    where: { owner_connection_id: connectionId, status: 'disabled' },
  });
  g.add(grantedAudit(g, ctx, audit));
  await g.commit();
}
