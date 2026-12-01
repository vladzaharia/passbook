import type { LinkageSignal } from '../../../shared/contracts/billing-linkage.ts';
import { all, first, run } from '../../platform/db.ts';

export interface FindingRow {
  id: string;
  signal: LinkageSignal;
  signal_key: string;
  org_ids: string;
  status: 'open' | 'combined' | 'dismissed';
  payer_org_id: string | null;
  first_seen_at: number;
  decided_at: number | null;
}

const COLUMNS = 'id, signal, signal_key, org_ids, status, payer_org_id, first_seen_at, decided_at';

export const findingById = (db: D1Database, id: string) =>
  first<FindingRow>(db, `SELECT ${COLUMNS} FROM billing_linkage_findings WHERE id = ?`, [id]);

export const listFindings = (db: D1Database, status: FindingRow['status'] | undefined) =>
  all<FindingRow>(
    db,
    `SELECT ${COLUMNS} FROM billing_linkage_findings${status ? ' WHERE status = ?' : ''}
     ORDER BY first_seen_at DESC, id`,
    status ? [status] : [],
  );

export const orgsByIds = (db: D1Database, ids: string[]) =>
  ids.length === 0
    ? Promise.resolve([])
    : all<{ id: string; name: string; slug: string }>(
        db,
        `SELECT id, name, slug FROM orgs WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name, id`,
        ids,
      );

/** An open finding is refreshed; a decided one is never touched. */
export const upsertFinding = (
  db: D1Database,
  f: { id: string; signal: LinkageSignal; key: string; orgIds: string[]; now: number },
) =>
  run(
    db,
    `INSERT INTO billing_linkage_findings (id, signal, signal_key, org_ids, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (signal, signal_key) DO UPDATE SET org_ids = excluded.org_ids, last_seen_at = excluded.last_seen_at
     WHERE billing_linkage_findings.status = 'open'`,
    [f.id, f.signal, f.key, JSON.stringify(f.orgIds), f.now, f.now],
  );

/** Open findings that were not seen in this run no longer hold. */
export const dropStaleOpen = (db: D1Database, before: number) =>
  run(db, `DELETE FROM billing_linkage_findings WHERE status = 'open' AND last_seen_at < ?`, [
    before,
  ]);

/** Moves an open finding to a decision. False when it was already decided. */
export async function decideFinding(
  db: D1Database,
  d: {
    id: string;
    status: 'combined' | 'dismissed';
    payerOrgId: string | null;
    by: string;
    now: number;
  },
): Promise<boolean> {
  const res = await run(
    db,
    `UPDATE billing_linkage_findings SET status = ?, payer_org_id = ?, decided_by = ?, decided_at = ?, last_seen_at = ?
     WHERE id = ? AND status = 'open'`,
    [d.status, d.payerOrgId, d.by, d.now, d.now, d.id],
  );
  return res.changes > 0;
}

export interface Pair {
  key: string;
  org_id: string;
}

const LIVE_ORG = `o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard'`;
const ADMIN_ROLE = `m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) r WHERE r.value = 'org_admin')`;

export const adminPairs = (db: D1Database) =>
  all<Pair>(
    db,
    `SELECT m.user_id AS key, m.org_id FROM org_memberships m JOIN orgs o ON o.id = m.org_id
     WHERE ${LIVE_ORG} AND ${ADMIN_ROLE}`,
  );

export const emailPairs = (db: D1Database) =>
  all<Pair>(
    db,
    `SELECT lower(u.primary_email) AS key, m.org_id FROM org_memberships m
     JOIN orgs o ON o.id = m.org_id JOIN users u ON u.id = m.user_id
     WHERE ${LIVE_ORG} AND ${ADMIN_ROLE} AND u.status = 'active'`,
  );

export const identityPairs = (db: D1Database) =>
  all<Pair>(
    db,
    `SELECT o.default_identity_id AS key, o.id AS org_id FROM orgs o
     WHERE ${LIVE_ORG} AND o.default_identity_id IS NOT NULL`,
  );

/** The org's published contact address (`privacy.email`). No billing contact is stored, so this org setting is the contact signal. */
export const contactPairs = (db: D1Database) =>
  all<Pair>(
    db,
    `SELECT lower(json_extract(s.value, '$')) AS key, substr(s.scope, 5) AS org_id FROM settings s
     JOIN orgs o ON o.id = substr(s.scope, 5)
     WHERE s.key = 'privacy.email' AND s.scope GLOB 'org:*' AND ${LIVE_ORG}
       AND json_type(s.value) = 'text'`,
  );

/** Other live Stub orgs where the user is an org admin. */
export const stubAdminOrgs = (db: D1Database, userId: string, exceptOrgId: string | null) =>
  all<{ org_id: string }>(
    db,
    `SELECT m.org_id FROM org_memberships m JOIN orgs o ON o.id = m.org_id
     WHERE ${LIVE_ORG} AND ${ADMIN_ROLE} AND m.user_id = ? AND m.org_id != ?
       AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active'),
                    (SELECT e.preset FROM org_entitlements e WHERE e.org_id = o.id)) = 'trial'`,
    [userId, exceptOrgId ?? ''],
  );

export const orgPlan = (db: D1Database, orgId: string) =>
  first<{ plan: string | null }>(
    db,
    `SELECT COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = ? AND s.status = 'active'),
                     (SELECT e.preset FROM org_entitlements e WHERE e.org_id = ?)) AS plan`,
    [orgId, orgId],
  );

export const orgAdminIds = (db: D1Database, orgId: string) =>
  all<{ user_id: string }>(
    db,
    `SELECT m.user_id FROM org_memberships m WHERE m.org_id = ? AND ${ADMIN_ROLE}`,
    [orgId],
  );
