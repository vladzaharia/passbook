import { ConnectorError } from '../../connectors/types.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { Settle } from '../../platform/repo-idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ApiKeyAuthority, actorOf } from './access.ts';
import {
  boundConnectionKey,
  insertConnectionKey,
  openConnectionKeys,
} from './repo-connection-key.ts';
import type { ApiKeyRow } from './repo-row.ts';
import { assertSandboxCeiling } from './sandbox-ceiling.ts';
import { type ApiKeyDto, toDto } from './service-dto.ts';
import { newSecret } from './service-secret.ts';

/** The connection a key is minted for: its org and what the route read of it. */
export interface KeyConnection {
  id: string;
  orgId: string;
  connectorType: string;
  name: string;
}

/** The connection's open key in the caller's mode, as the read route shows it (never the secret). */
export async function readConnectionKey(
  ctx: ServiceContext,
  connection: { id: string; orgId: string },
  mode: string,
) {
  const row = await boundConnectionKey(
    ctx.env.DB,
    connection.orgId,
    connection.id,
    mode,
    ctx.clock.now(),
  );
  if (!row) throw new NotFoundError('This connection has no key.', 'CONNECTION_KEY_NOT_FOUND');
  return row;
}

/** A Zapier connection's test needs the open Live key its Zaps sign in with. */
export async function assertLiveKey(
  ctx: ServiceContext,
  connection: { id: string; orgId: string },
): Promise<void> {
  const open = await boundConnectionKey(
    ctx.env.DB,
    connection.orgId,
    connection.id,
    'live',
    ctx.clock.now(),
  );
  if (!open) throw new ConnectorError('NO_KEY');
}

export function assertZapier(connection: { connectorType: string }): void {
  if (connection.connectorType !== 'zapier')
    throw new ValidationError(
      'Only a Zapier connection has a Zapier key.',
      [{ path: 'id', message: 'Not a Zapier connection.' }],
      'CONNECTION_NOT_ZAPIER',
    );
}

/**
 * The key a Zapier connection's hooks are made with: `zapier:hooks` only, bound to the connection for life,
 * with no expiry and no children. A connection has one key per mode: minting again replaces
 * the principal's mode's key only and clears that mode's disabled hooks, so each Zap subscribes again. The secret is returned once.
 */
export async function mintConnectionKey(
  ctx: ServiceContext,
  authority: ApiKeyAuthority,
  connection: KeyConnection,
  settle?: Settle<ApiKeyDto & { secret: string }>,
): Promise<ApiKeyDto & { secret: string }> {
  if (authority.kind === 'platform' || authority.orgId !== connection.orgId)
    throw new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
  assertZapier(connection);
  await assertSandboxCeiling(ctx.env.DB, connection.orgId, ['zapier:hooks']);
  const mode = authority.mode;
  const { prefix, label, secret, hash } = await newSecret(ctx, 'service', mode);
  const row: ApiKeyRow = {
    id: ctx.ids.id(),
    org_id: connection.orgId,
    name: `Zapier: ${connection.name}`.slice(0, 120),
    prefix,
    key_hash: hash,
    scopes: '["zapier:hooks"]',
    mode,
    created_by: authority.kind === 'api_key' ? null : authority.userId,
    created_at: ctx.clock.now(),
    last_used_at: null,
    expires_at: null,
    revoked_at: null,
    kind: 'service',
    roles: '[]',
    membership_id: null,
    retire_at: null,
    restricted: 0,
    ip_allow: null,
    rate_tier: 't60',
    secret_label: label,
    parent_key_id: null,
    rotated_from: null,
    created_by_key: authority.kind === 'api_key' ? authority.keyId : null,
    last_ip_prefix: null,
    created_amr: authority.kind === 'api_key' ? null : authority.amr,
  };
  const previous = await openConnectionKeys(ctx.env.DB, connection.id, mode);
  const minted = { ...toDto(row), secret };
  await insertConnectionKey(
    ctx,
    row,
    authority,
    {
      orgId: row.org_id,
      ...actorOf(authority),
      action: 'api_key.create',
      targetType: 'api_key',
      targetId: row.id,
      detail: {
        name: row.name,
        kind: 'service',
        scopes: ['zapier:hooks'],
        mode,
        connectionId: connection.id,
        ...(previous.length ? { replaced: previous } : {}),
      },
    },
    connection.id,
    previous,
    settle ? [settle(minted)] : [],
  );
  return minted;
}
