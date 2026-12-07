import type { Envelope } from '../../platform/crypto.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface ConfigRow {
  id: string;
  org_id: string;
  state: 'draft' | 'tested' | 'enabled' | 'enforced' | 'suspended';
  issuer: string;
  client_id: string;
  version: number;
  tested_at: number | null;
  updated_at: number;
}

export interface DomainRow {
  id: string;
  org_id: string;
  config_id: string;
  domain: string;
  token: string;
  verified_at: number | null;
  last_checked_at: number | null;
  last_ok_at: number | null;
  error_since: number | null;
  suspended_at: number | null;
}

const CONFIG_COLUMNS = 'id, org_id, state, issuer, client_id, version, tested_at, updated_at';

export const getConfig = (db: D1Database, orgId: string) =>
  first<ConfigRow>(db, `SELECT ${CONFIG_COLUMNS} FROM org_sso_configs WHERE org_id = ?`, [orgId]);

export const listDomains = (db: D1Database, orgId: string) =>
  all<DomainRow>(db, 'SELECT * FROM org_sso_domains WHERE org_id = ? ORDER BY domain', [orgId]);

export async function orgName(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);
  return row?.name ?? null;
}

export const REVOKE_ORG_SESSIONS = `UPDATE sessions SET revoked_at = ?
  WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL`;

export interface ConfigWrite {
  id: string;
  orgId: string;
  issuer: string;
  clientId: string;
  envelope: Envelope | null;
  keep: string[];
  add: { id: string; domain: string; token: string }[];
  by: string;
  now: number;
}

/**
 * Creates the org's config or changes it, in one batch: state back to draft, the version up, domains no longer listed
 * removed, new ones added, every org sign-on session of the org revoked, and the audit row. A sealed secret replaces
 * the old one; none leaves it.
 */
export async function writeConfig(
  ctx: ServiceContext,
  w: ConfigWrite,
  exists: boolean,
  audit: AuditEntry,
): Promise<void> {
  const db = ctx.env.DB;
  const env = w.envelope;
  const head = exists
    ? stmt(
        db,
        `UPDATE org_sso_configs SET issuer = ?, client_id = ?, state = 'draft', tested_at = NULL, tested_by = NULL,
           version = version + 1, updated_at = ?,
           kek_version = COALESCE(?, kek_version), iv = COALESCE(?, iv),
           wrapped_dek = COALESCE(?, wrapped_dek), ciphertext = COALESCE(?, ciphertext)
         WHERE id = ?`,
        [
          w.issuer,
          w.clientId,
          w.now,
          env?.kekVersion ?? null,
          env?.iv ?? null,
          env?.wrappedDek ?? null,
          env?.ciphertext ?? null,
          w.id,
        ],
      )
    : stmt(
        db,
        `INSERT INTO org_sso_configs (id, org_id, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          w.id,
          w.orgId,
          w.issuer,
          w.clientId,
          env?.kekVersion ?? 0,
          env?.iv ?? new Uint8Array(),
          env?.wrappedDek ?? new Uint8Array(),
          env?.ciphertext ?? new Uint8Array(),
          w.by,
          w.now,
          w.now,
        ],
      );
  const keepMarks = w.keep.map(() => '?').join(', ');
  await batch(db, [
    head,
    stmt(
      db,
      `DELETE FROM org_sso_domains WHERE config_id = ?${w.keep.length ? ` AND domain NOT IN (${keepMarks})` : ''}`,
      [w.id, ...w.keep],
    ),
    ...w.add.map((d) =>
      stmt(
        db,
        `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [d.id, w.orgId, w.id, d.domain, d.token, w.now],
      ),
    ),
    stmt(db, REVOKE_ORG_SESSIONS, [w.now, w.orgId]),
    auditStmt(db, ctx, audit),
  ]);
}

/** Domains whose last check is older than `before`, or that were never checked, for the job. */
export const dueDomains = (db: D1Database, before: number, limit: number) =>
  all<DomainRow & { state: ConfigRow['state'] }>(
    db,
    `SELECT d.*, c.state FROM org_sso_domains d JOIN org_sso_configs c ON c.id = d.config_id
     WHERE d.last_checked_at IS NULL OR d.last_checked_at < ? ORDER BY d.last_checked_at LIMIT ?`,
    [before, limit],
  );

/** A good check: verified (first time or again), errors cleared. */
export async function markDomainOk(db: D1Database, id: string, now: number): Promise<void> {
  await run(
    db,
    `UPDATE org_sso_domains SET verified_at = COALESCE(verified_at, ?), last_checked_at = ?, last_ok_at = ?,
       error_since = NULL, suspended_at = NULL WHERE id = ?`,
    [now, now, now, id],
  );
}

export async function markDomainChecked(
  db: D1Database,
  id: string,
  now: number,
  errored: boolean,
): Promise<void> {
  await run(
    db,
    `UPDATE org_sso_domains SET last_checked_at = ?, error_since = ${errored ? 'COALESCE(error_since, ?)' : 'NULL'} WHERE id = ?`,
    errored ? [now, now, id] : [now, id],
  );
}

/**
 * Suspends one verified domain and ends the org sign-on sessions of the people on it, in one batch with its audit
 * row. False when it was already suspended.
 */
export async function suspendDomain(
  ctx: ServiceContext,
  d: DomainRow,
  now: number,
  reason: 'absent' | 'resolver_errors',
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const [done] = await batch(db, [
    stmt(
      db,
      'UPDATE org_sso_domains SET suspended_at = ?, last_checked_at = ? WHERE id = ? AND suspended_at IS NULL',
      [now, now, d.id],
    ),
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ?
       WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL
         AND user_id IN (SELECT id FROM users WHERE lower(primary_email) LIKE ?)`,
      [now, d.org_id, `%@${d.domain}`],
    ),
    auditStmtWhere(
      db,
      ctx,
      { ...audit, detail: { ...audit.detail, reason } },
      'EXISTS (SELECT 1 FROM org_sso_domains WHERE id = ? AND suspended_at = ?)',
      [d.id, now],
    ),
  ]);
  return (done?.meta.changes ?? 0) > 0;
}

/** A config whose every domain has lapsed is suspended; one that was suspended and has a current domain again goes back to draft. */
export async function syncState(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  windowMs: number,
): Promise<'suspended' | 'draft' | null> {
  const db = ctx.env.DB;
  const current = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM org_sso_domains
     WHERE org_id = ? AND verified_at IS NOT NULL AND suspended_at IS NULL AND last_ok_at >= ?`,
    [orgId, now - windowMs],
  );
  const config = await getConfig(db, orgId);
  if (!config) return null;
  const has = (current?.n ?? 0) > 0;
  if (!has && config.state !== 'suspended' && config.state !== 'draft') {
    await batch(db, [
      stmt(db, "UPDATE org_sso_configs SET state = 'suspended', updated_at = ? WHERE id = ?", [
        now,
        config.id,
      ]),
      stmt(db, REVOKE_ORG_SESSIONS, [now, orgId]),
      auditStmt(db, ctx, {
        actorType: 'system',
        actorId: null,
        orgId,
        action: 'org_sso.suspended',
        targetType: 'org_sso_config',
        targetId: config.id,
        detail: { reason: 'no_current_domain' },
      }),
    ]);
    return 'suspended';
  }
  if (has && config.state === 'suspended') {
    await run(
      db,
      "UPDATE org_sso_configs SET state = 'draft', tested_at = NULL, updated_at = ? WHERE id = ?",
      [now, config.id],
    );
    return 'draft';
  }
  return null;
}
