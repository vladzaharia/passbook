import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { capabilityChecks, keyScope, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ApiKeyAuthority } from './access.ts';
import { keyInsert } from './repo-key-insert.ts';
import type { ApiKeyRow } from './repo-row.ts';

export type TenantKeyAuthority = Exclude<ApiKeyAuthority, { kind: 'platform' }>;

/** The connection's keys of one mode that are not revoked: the ones a new key of that mode replaces (a retiring one too). */
export const openConnectionKeys = async (db: D1Database, connectionId: string, mode: string) =>
  (
    await all<{ key_id: string }>(
      db,
      `SELECT b.key_id FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
       WHERE b.connection_id = ? AND k.mode = ? AND k.revoked_at IS NULL ORDER BY b.created_at, b.key_id`,
      [connectionId, mode],
    )
  ).map((row) => row.key_id);

/**
 * Mints a connection's key under `org_mode.api_key.connection` (the connection has one key per mode, and the grant
 * stores the principal's mode), in one batch: the key, its binding, the end of the connection's previous keys of that mode
 * and the removal of its disabled owned endpoints of that mode (a reconnect: the Zaps subscribe again). The batch
 * refuses when the connection holds an open key of that mode outside `previous` (a concurrent mint or rotation got there
 * first). The key takes no `api.keys` slot.
 * A session needs `integrations:manage`; a key needs `connections:write` (the route) and `api-keys:write` (here).
 */
export async function insertConnectionKey(
  ctx: ServiceContext,
  key: ApiKeyRow,
  authority: TenantKeyAuthority,
  audit: AuditEntry,
  connectionId: string,
  previous: readonly string[],
  before: readonly D1PreparedStatement[] = [],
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
      tenantCheck(
        'stale',
        `NOT EXISTS (SELECT 1 FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
          WHERE b.connection_id = ? AND k.org_id = {org} AND k.mode = {mode} AND k.revoked_at IS NULL
            AND k.id NOT IN (${previous.map(() => '?').join(', ')}))`,
        [connectionId, ...previous],
      ),
    ],
    // A connection gone between read and commit is a conflict: the retry reads it and gets a plain 404.
    codes: { lineage: 'CONNECTION_KEY_CHANGED', stale: 'CONNECTION_KEY_CHANGED' },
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
  g.delete('webhook_endpoints', {
    where: { owner_connection_id: connectionId, status: 'disabled' },
  });
  g.add(grantedAudit(g, ctx, audit));
  await grantedBatchWith(ctx.env.DB, [g], [], before);
}

/** The connection's open key of one mode, whatever it is named; a key past its `retire_at` is not open. */
export const boundConnectionKey = (
  db: D1Database,
  orgId: string,
  connectionId: string,
  mode: string,
  now: number,
) =>
  first<ApiKeyRow>(
    db,
    `SELECT k.* FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
     WHERE k.org_id = ? AND b.connection_id = ? AND k.mode = ? AND k.revoked_at IS NULL
       AND (k.retire_at IS NULL OR k.retire_at > ?) ORDER BY b.created_at DESC LIMIT 1`,
    [orgId, connectionId, mode, now],
  );
