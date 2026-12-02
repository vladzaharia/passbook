import type { LinkageSignal } from '../../../shared/contracts/billing-linkage.ts';
import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant, jobGrant } from '../../platform/authority.ts';
import { lt } from '../../platform/authority-expr.ts';
import {
  BILLING_LINKAGE_DECIDE_PURPOSE,
  BILLING_LINKAGE_JOB_PURPOSE,
} from '../../platform/authority-restricted/billing-linkage.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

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

/** Newest first. `after` is the last row of the previous page; one row past `limit` says there is more. */
export function listFindings(
  db: D1Database,
  q: {
    status?: FindingRow['status'] | undefined;
    after?: { at: number; id: string } | undefined;
    limit: number;
  },
) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.status) {
    where.push('status = ?');
    params.push(q.status);
  }
  if (q.after) {
    where.push('(first_seen_at < ? OR (first_seen_at = ? AND id < ?))');
    params.push(q.after.at, q.after.at, q.after.id);
  }
  params.push(q.limit + 1);
  return all<FindingRow>(
    db,
    `SELECT ${COLUMNS} FROM billing_linkage_findings${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
     ORDER BY first_seen_at DESC, id DESC LIMIT ?`,
    params,
  );
}

export const orgsByIds = (db: D1Database, ids: string[]) =>
  ids.length === 0
    ? Promise.resolve([])
    : all<{ id: string; name: string; slug: string }>(
        db,
        `SELECT id, name, slug FROM orgs WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name, id`,
        ids,
      );

export interface NewFinding {
  id: string;
  signal: LinkageSignal;
  key: string;
  orgIds: string[];
}

const UPSERT_CHUNK = 20;

/** `platform.job.billing_linkage`: open findings are refreshed in batches; a decided one is never touched. */
export async function upsertFindings(
  ctx: ServiceContext,
  findings: readonly NewFinding[],
  now: number,
): Promise<void> {
  for (let i = 0; i < findings.length; i += UPSERT_CHUNK) {
    const g = jobGrant(ctx, {
      purpose: BILLING_LINKAGE_JOB_PURPOSE,
      job: 'billing-linkage',
      tables: ['billing_linkage_findings'],
    });
    for (const f of findings.slice(i, i + UPSERT_CHUNK))
      g.upsert(
        'billing_linkage_findings',
        ['id', 'signal', 'signal_key', 'org_ids', 'first_seen_at', 'last_seen_at'],
        [f.id, f.signal, f.key, JSON.stringify(f.orgIds), now, now],
        { update: ['org_ids', 'last_seen_at'], where: { status: 'open' } },
      );
    await g.commit();
  }
}

/** Open findings that no slice of the pass that began at `since` saw no longer hold. */
export async function dropStaleOpen(ctx: ServiceContext, since: number): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_LINKAGE_JOB_PURPOSE,
    job: 'billing-linkage',
    tables: ['billing_linkage_findings'],
  });
  g.delete('billing_linkage_findings', { where: { status: 'open', last_seen_at: lt(since) } });
  await g.commit();
}

/** `platform.billing.linkage_decide`: moves an open finding to a decision, with its audit row in the same batch. */
export async function decideFinding(
  ctx: ServiceContext,
  admin: PlatformCaller,
  d: {
    id: string;
    status: 'combined' | 'dismissed';
    payerOrgId: string | null;
    by: string;
    now: number;
  },
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_LINKAGE_DECIDE_PURPOSE,
    principal: callerPrincipal(admin),
    target: d.id,
    tables: ['billing_linkage_findings'],
    codes: { lineage: 'LINKAGE_ALREADY_DECIDED' },
  });
  g.update('billing_linkage_findings', {
    set: {
      status: d.status,
      payer_org_id: d.payerOrgId,
      decided_by: d.by,
      decided_at: d.now,
      last_seen_at: d.now,
    },
    where: { id: d.id, status: 'open' },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}

export interface Pair {
  key: string;
  org_id: string;
}

const LIVE_ORG = `o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard'`;
const ADMIN_ROLE = `m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) r WHERE r.value = 'org_admin')`;

/** One signal as SQL: the key the orgs share, the org it belongs to, and where both come from. */
interface Source {
  key: string;
  org: string;
  from: string;
  where: string;
}

const EMAIL_DOMAIN = `lower(substr(u.primary_email, instr(u.primary_email, '@') + 1))`;

export const SOURCES = {
  admin: {
    key: 'm.user_id',
    org: 'm.org_id',
    from: 'org_memberships m JOIN orgs o ON o.id = m.org_id',
    where: `${LIVE_ORG} AND ${ADMIN_ROLE}`,
  },
  domain: {
    key: EMAIL_DOMAIN,
    org: 'm.org_id',
    from: 'org_memberships m JOIN orgs o ON o.id = m.org_id JOIN users u ON u.id = m.user_id',
    where: `${LIVE_ORG} AND ${ADMIN_ROLE} AND u.status = 'active' AND u.primary_email LIKE '%@%'`,
  },
  identity: {
    key: 'o.default_identity_id',
    org: 'o.id',
    from: 'orgs o',
    where: `${LIVE_ORG} AND o.default_identity_id IS NOT NULL`,
  },
  /** The org's published contact address (`privacy.email`). No billing contact is stored, so this org setting is the contact signal. */
  contact: {
    key: `lower(json_extract(s.value, '$'))`,
    org: 'o.id',
    from: 'settings s JOIN orgs o ON o.id = substr(s.scope, 5)',
    where: `s.key = 'privacy.email' AND s.scope GLOB 'org:*' AND ${LIVE_ORG} AND json_type(s.value) = 'text'`,
  },
} as const satisfies Record<string, Source>;

/** Bound values per statement; D1 allows 100. */
const IN_CHUNK = 50;
const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** The next `limit` live standard orgs after `after`, by id: one slice of a detector pass. */
export async function orgSlice(db: D1Database, after: string, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT o.id FROM orgs o WHERE ${LIVE_ORG} AND o.id > ? ORDER BY o.id LIMIT ?`,
    [after, limit],
  );
  return rows.map((r) => r.id);
}

/** The keys these orgs hold for a signal. */
export async function keysOfOrgs(
  db: D1Database,
  s: Source,
  orgIds: readonly string[],
): Promise<string[]> {
  const keys = new Set<string>();
  for (let i = 0; i < orgIds.length; i += IN_CHUNK) {
    const part = orgIds.slice(i, i + IN_CHUNK);
    const rows = await all<{ key: string | null }>(
      db,
      `SELECT DISTINCT ${s.key} AS key FROM ${s.from} WHERE ${s.where} AND ${s.org} IN (${marks(part.length)})`,
      part,
    );
    for (const r of rows) if (r.key) keys.add(r.key);
  }
  return [...keys];
}

/** Every live org that holds one of these keys, whichever slice it is in. */
export async function pairsOfKeys(
  db: D1Database,
  s: Source,
  keys: readonly string[],
): Promise<Pair[]> {
  const out: Pair[] = [];
  for (let i = 0; i < keys.length; i += IN_CHUNK) {
    const part = keys.slice(i, i + IN_CHUNK);
    out.push(
      ...(await all<Pair>(
        db,
        `SELECT ${s.key} AS key, ${s.org} AS org_id FROM ${s.from} WHERE ${s.where} AND ${s.key} IN (${marks(part.length)})`,
        part,
      )),
    );
  }
  return out;
}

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
