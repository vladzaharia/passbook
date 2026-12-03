import type { Envelope } from '../../platform/crypto.ts';
import { batch, first, run, stmt } from '../../platform/db.ts';

function bytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return Uint8Array.from(value as number[]);
}

// Flows

export interface FlowInsert {
  stateHash: string;
  orgId: string;
  userId: string;
  sessionId: string;
  connectionId: string;
  connectorType: string;
  tokenUrl: string;
  revokeUrl: string | null;
  verifier: Envelope | null;
  now: number;
  expiresAt: number;
}

export async function insertFlow(db: D1Database, f: FlowInsert): Promise<void> {
  await run(
    db,
    `INSERT INTO oauth_flows (state_hash, org_id, user_id, session_id, connection_id, connector_type,
       token_url, revoke_url, verifier_kek_version, verifier_iv, verifier_wrapped_dek, verifier_ciphertext, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      f.stateHash,
      f.orgId,
      f.userId,
      f.sessionId,
      f.connectionId,
      f.connectorType,
      f.tokenUrl,
      f.revokeUrl,
      f.verifier?.kekVersion ?? null,
      f.verifier?.iv ?? null,
      f.verifier?.wrappedDek ?? null,
      f.verifier?.ciphertext ?? null,
      f.now,
      f.expiresAt,
    ],
  );
}

export interface ConsumedFlow {
  orgId: string;
  connectionId: string;
  tokenUrl: string;
  revokeUrl: string | null;
  verifier: Envelope | null;
}

/**
 * Single use: the state is spent by the one statement that checks every binding (user, session, connector
 * type, expiry, and a connection still in the flow's org). Any mismatch matches no row and spends nothing.
 */
export async function consumeFlow(
  db: D1Database,
  c: { stateHash: string; userId: string; sessionId: string; connectorType: string; now: number },
): Promise<ConsumedFlow | null> {
  const r = await first<{
    org_id: string;
    connection_id: string;
    token_url: string;
    revoke_url: string | null;
    verifier_kek_version: number | null;
    verifier_iv: unknown;
    verifier_wrapped_dek: unknown;
    verifier_ciphertext: unknown;
  }>(
    db,
    `UPDATE oauth_flows SET consumed_at = ?
     WHERE state_hash = ? AND user_id = ? AND session_id = ? AND connector_type = ?
       AND consumed_at IS NULL AND expires_at > ?
       AND EXISTS (SELECT 1 FROM connections WHERE id = oauth_flows.connection_id AND org_id = oauth_flows.org_id)
     RETURNING org_id, connection_id, token_url, revoke_url, verifier_kek_version, verifier_iv, verifier_wrapped_dek, verifier_ciphertext`,
    [c.now, c.stateHash, c.userId, c.sessionId, c.connectorType, c.now],
  );
  if (!r) return null;
  return {
    orgId: r.org_id,
    connectionId: r.connection_id,
    tokenUrl: r.token_url,
    revokeUrl: r.revoke_url,
    verifier:
      r.verifier_kek_version === null
        ? null
        : {
            kekVersion: r.verifier_kek_version,
            iv: bytes(r.verifier_iv),
            wrappedDek: bytes(r.verifier_wrapped_dek),
            ciphertext: bytes(r.verifier_ciphertext),
          },
  };
}

/** A flow of this user and session whose ten minutes ran out unspent; the state is spent by the lookup. */
export async function lapsedFlow(
  db: D1Database,
  c: { stateHash: string; userId: string; sessionId: string; connectorType: string; now: number },
): Promise<{ connectionId: string } | null> {
  const r = await first<{ connection_id: string }>(
    db,
    `UPDATE oauth_flows SET consumed_at = ?
     WHERE state_hash = ? AND user_id = ? AND session_id = ? AND connector_type = ?
       AND consumed_at IS NULL AND expires_at <= ?
       AND EXISTS (SELECT 1 FROM connections WHERE id = oauth_flows.connection_id AND org_id = oauth_flows.org_id)
     RETURNING connection_id`,
    [c.now, c.stateHash, c.userId, c.sessionId, c.connectorType, c.now],
  );
  return r ? { connectionId: r.connection_id } : null;
}

/** Spent flows are kept an hour for support, then go with the expired ones. */
export async function purgeFlows(db: D1Database, now: number): Promise<number> {
  const r = await run(
    db,
    'DELETE FROM oauth_flows WHERE expires_at < ? OR (consumed_at IS NOT NULL AND consumed_at < ?)',
    [now - 3_600_000, now - 3_600_000],
  );
  return r.changes;
}

// Tokens

export interface TokenState {
  version: number;
  leaseOwner: string | null;
  leaseUntil: number;
  /** The vendor URLs pinned when the connection was connected. */
  tokenUrl: string;
  revokeUrl: string | null;
  connectedAt: number;
  /** When the current token was minted by a refresh; null until the first one. */
  refreshedAt: number | null;
  /** Set when the vendor refused the refresh token; only a new sign-in clears it. */
  reconnectAt: number | null;
}

export function getTokenState(
  db: D1Database,
  orgId: string,
  connectionId: string,
): Promise<TokenState | null> {
  return first<{
    version: number;
    lease_owner: string | null;
    lease_until: number;
    token_url: string;
    revoke_url: string | null;
    connected_at: number;
    refreshed_at: number | null;
    reconnect_at: number | null;
  }>(
    db,
    `SELECT version, lease_owner, lease_until, token_url, revoke_url, connected_at, refreshed_at, reconnect_at
     FROM connection_oauth
     WHERE connection_id = ? AND org_id = ?`,
    [connectionId, orgId],
  ).then((r) =>
    r
      ? {
          version: r.version,
          leaseOwner: r.lease_owner,
          leaseUntil: r.lease_until,
          tokenUrl: r.token_url,
          revokeUrl: r.revoke_url,
          connectedAt: r.connected_at,
          refreshedAt: r.refreshed_at,
          reconnectAt: r.reconnect_at,
        }
      : null,
  );
}

/** First connect or reconnect: the envelope and the state row change together (the connection's pointer moves through the connection grant). */
export async function storeConnectedTokens(
  db: D1Database,
  c: {
    connectionId: string;
    orgId: string;
    envelope: Envelope;
    tokenUrl: string;
    revokeUrl: string | null;
    userId: string;
    now: number;
  },
): Promise<void> {
  const e = c.envelope;
  const results = await batch(db, [
    stmt(
      db,
      `INSERT INTO credentials (id, org_id, kind, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at)
       SELECT ?, ?, 'connector', ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM connections WHERE id = ? AND org_id = ?)
       ON CONFLICT (id) DO UPDATE SET kek_version = excluded.kek_version, iv = excluded.iv,
         wrapped_dek = excluded.wrapped_dek, ciphertext = excluded.ciphertext, rotated_at = excluded.created_at`,
      [
        c.connectionId,
        c.orgId,
        e.kekVersion,
        e.iv,
        e.wrappedDek,
        e.ciphertext,
        c.userId,
        c.now,
        c.connectionId,
        c.orgId,
      ],
    ),
    stmt(
      db,
      `INSERT INTO connection_oauth (connection_id, org_id, token_url, revoke_url, version, connected_at)
       SELECT ?, ?, ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM credentials WHERE id = ? AND org_id = ?)
       ON CONFLICT (connection_id) DO UPDATE SET version = version + 1, lease_owner = NULL, lease_until = 0,
         connected_at = excluded.connected_at, refreshed_at = NULL, reconnect_at = NULL, token_url = excluded.token_url, revoke_url = excluded.revoke_url`,
      [c.connectionId, c.orgId, c.tokenUrl, c.revokeUrl, c.now, c.connectionId, c.orgId],
    ),
  ]);
  if ((results[1]?.meta.changes ?? 0) !== 1) throw new Error('oauth connect lost its connection');
}

/** Takes the refresh lease; true when this caller holds it. */
export async function claimLease(
  db: D1Database,
  c: { connectionId: string; orgId: string; owner: string; now: number; until: number },
): Promise<boolean> {
  const r = await run(
    db,
    `UPDATE connection_oauth SET lease_owner = ?, lease_until = ?
     WHERE connection_id = ? AND org_id = ? AND lease_until <= ?`,
    [c.owner, c.until, c.connectionId, c.orgId, c.now],
  );
  return r.changes === 1;
}

export async function releaseLease(
  db: D1Database,
  c: { connectionId: string; orgId: string; owner: string },
): Promise<void> {
  await run(
    db,
    'UPDATE connection_oauth SET lease_owner = NULL, lease_until = 0 WHERE connection_id = ? AND org_id = ? AND lease_owner = ?',
    [c.connectionId, c.orgId, c.owner],
  );
}

/** Keeps the replaced envelope, writes the new one and bumps the version, only while the lease and version still hold. */
export async function rotateTokens(
  db: D1Database,
  c: {
    connectionId: string;
    orgId: string;
    owner: string;
    version: number;
    envelope: Envelope;
    historyId: string;
    now: number;
    keepUntil: number;
  },
): Promise<boolean> {
  const e = c.envelope;
  const held = `EXISTS (SELECT 1 FROM connection_oauth WHERE connection_id = ? AND lease_owner = ? AND version = ?)`;
  const heldParams = [c.connectionId, c.owner, c.version];
  const results = await batch(db, [
    stmt(
      db,
      `INSERT INTO connection_oauth_history (id, connection_id, org_id, kek_version, iv, wrapped_dek, ciphertext, retired_at, purge_after)
       SELECT ?, id, org_id, kek_version, iv, wrapped_dek, ciphertext, ?, ? FROM credentials
       WHERE id = ? AND org_id = ? AND ${held}`,
      [c.historyId, c.now, c.keepUntil, c.connectionId, c.orgId, ...heldParams],
    ),
    stmt(
      db,
      `UPDATE credentials SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?, rotated_at = ?
       WHERE id = ? AND org_id = ? AND ${held}`,
      [
        e.kekVersion,
        e.iv,
        e.wrappedDek,
        e.ciphertext,
        c.now,
        c.connectionId,
        c.orgId,
        ...heldParams,
      ],
    ),
    stmt(
      db,
      `UPDATE connection_oauth SET version = version + 1, lease_owner = NULL, lease_until = 0, refreshed_at = ?
       WHERE connection_id = ? AND lease_owner = ? AND version = ?`,
      [c.now, ...heldParams],
    ),
  ]);
  return (results[2]?.meta.changes ?? 0) === 1;
}

/** Disconnect: the tokens and their history go. The caller clears the connection's pointer first. */
export async function deleteTokens(
  db: D1Database,
  c: { connectionId: string; orgId: string },
): Promise<void> {
  await batch(db, [
    stmt(db, 'DELETE FROM connection_oauth_history WHERE connection_id = ? AND org_id = ?', [
      c.connectionId,
      c.orgId,
    ]),
    stmt(db, 'DELETE FROM connection_oauth WHERE connection_id = ? AND org_id = ?', [
      c.connectionId,
      c.orgId,
    ]),
    stmt(db, "DELETE FROM credentials WHERE id = ? AND org_id = ? AND kind = 'connector'", [
      c.connectionId,
      c.orgId,
    ]),
  ]);
}

export async function purgeTokenHistory(db: D1Database, now: number): Promise<number> {
  const r = await run(db, 'DELETE FROM connection_oauth_history WHERE purge_after <= ?', [now]);
  return r.changes;
}
