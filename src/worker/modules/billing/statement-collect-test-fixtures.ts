import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import { all, first, run } from '../../platform/db.ts';
import { dayOf } from './statement-collect-dates.ts';
import {
  get,
  type Kit,
  post,
  ratedStatement,
  root,
  sUrl,
  ZONE,
} from './statement-test-fixtures.ts';

export const dbOf = (k: Kit) => k.rk.kit.env.DB;
export const codeOf = async (r: Response) => ((await r.json()) as { code: string }).code;
export const today = (k: Kit) => dayOf(k.rk.kit.clock.now(), ZONE);

export interface Issued {
  orgId: string;
  sid: string;
  admin: Record<string, string>;
  total: number;
  revision: number;
}

/** What the outbox leaves once the manual provider has taken the customer and the invoice. */
async function seedRefs(k: Kit, orgId: string, sid: string) {
  const at = k.rk.kit.clock.now();
  await run(
    dbOf(k),
    `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status, status_rank, synced_revision, created_at, updated_at)
     VALUES (?, ?, 'manual', 'customer', ?, ?, 'active', 0, 0, ?, ?), (?, ?, 'manual', 'invoice', ?, ?, 'awaiting_admin', 0, 2, ?, ?)`,
    [
      `rc-${sid}`,
      orgId,
      orgId,
      `man_cus_${orgId}`,
      at,
      at,
      `ri-${sid}`,
      orgId,
      sid,
      `man_inv_${sid}`,
      at,
      at,
    ],
  );
}

/** An approved, issued statement whose invoice the outbox has already written (unless `drain` is false). */
export async function issued(k: Kit, drain = true): Promise<Issued> {
  const s = await ratedStatement(k);
  const admin = await root(k);
  await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
  await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
  if (drain) await seedRefs(k, s.orgId, s.sid);
  const d = await detail(k, s.sid, admin);
  return { orgId: s.orgId, sid: s.sid, admin, total: d.totalMinor, revision: d.revision };
}

export async function detail(k: Kit, sid: string, admin: Record<string, string>) {
  return (await (await get(k, sUrl(sid), admin)).json()) as PlatformStatementDetailDto;
}

export const pay = (k: Kit, s: Issued, over: Record<string, unknown> = {}, key?: string) =>
  post(
    k,
    sUrl(s.sid, '/mark-paid'),
    s.admin,
    { revision: s.revision, amountMinor: s.total, paidOn: today(k), ...over },
    key,
  );

export const countOf = async (k: Kit, table: string, sid: string) =>
  (
    await first<{ n: number }>(
      dbOf(k),
      `SELECT COUNT(*) AS n FROM ${table} WHERE statement_id = ?`,
      [sid],
    )
  )?.n;

export const actionsOf = (k: Kit, sid: string) =>
  all<{
    action: string;
    fact_key: string;
    source: string;
    from_revision: number;
    to_revision: number;
  }>(
    dbOf(k),
    'SELECT action, fact_key, source, from_revision, to_revision FROM billing_statement_actions WHERE statement_id = ? ORDER BY rowid',
    [sid],
  );

export const refOf = (k: Kit, sid: string) =>
  first<{ remote_status: string; status_rank: number }>(
    dbOf(k),
    "SELECT remote_status, status_rank FROM billing_provider_refs WHERE entity = 'invoice' AND local_id = ?",
    [sid],
  );
