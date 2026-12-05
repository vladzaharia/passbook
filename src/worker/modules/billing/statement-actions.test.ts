import { beforeAll, describe, expect, it } from 'vitest';
import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { get, type Kit, kit, post, ratedStatement, root, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
let admin: Record<string, string>;
beforeAll(async () => {
  k = await kit();
}, 30_000);
/** A rated statement, and an admin whose step-up is fresh at the clock it moved to. */
async function fresh(creditMinor = 0) {
  const s = await ratedStatement(k, creditMinor);
  admin = await root(k);
  return s;
}
const db = () => k.rk.kit.env.DB;
const codeOf = async (r: Response) => ((await r.json()) as { code: string }).code;
const statusOf = (sid: string) =>
  first<{
    status: string;
    revision: number;
    approved_at: number | null;
    issued_at: number | null;
    settled_at: number | null;
  }>(
    db(),
    'SELECT status, revision, approved_at, issued_at, settled_at FROM billing_statements WHERE id = ?',
    [sid],
  );
const outbox = (sid: string) =>
  all<{ op: string; provider: string; subject_revision: number; created_at: number }>(
    db(),
    'SELECT op, provider, subject_revision, created_at FROM billing_outbox WHERE subject_id = ? ORDER BY created_at, id',
    [sid],
  );

describe('statement reads', () => {
  it('lists and retrieves a rated statement with its lines and allowed actions', async () => {
    const s = await fresh();
    const list = await get(
      k,
      `/api/v1/platform/billing/statements?orgId=${s.orgId}&status=rated`,
      admin,
    );
    expect(list.status).toBe(200);
    expect(((await list.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
      s.sid,
    ]);
    const res = await get(k, sUrl(s.sid), admin);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body.lines.length).toBeGreaterThan(0);
    expect(body.allowedActions).toEqual(expect.arrayContaining(['approve', 'rerate']));
    expect((await get(k, sUrl('nope'), admin)).status).toBe(404);
  });
});

describe('approve', () => {
  it('approves a statement the admin has seen, keeps its lines and writes one action and audit row', async () => {
    const s = await fresh();
    const res = await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0, note: 'ok for May' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body).toMatchObject({ status: 'approved', revision: 1 });
    expect(body.lines.length).toBeGreaterThan(0);
    expect((await statusOf(s.sid))?.approved_at).not.toBeNull();
    const actions = await all<{ action: string; fact_key: string; actor_kind: string }>(
      db(),
      'SELECT action, fact_key, actor_kind FROM billing_statement_actions WHERE statement_id = ?',
      [s.sid],
    );
    expect(actions).toEqual([{ action: 'approve', fact_key: 'approve', actor_kind: 'user' }]);
    const audit = await first<{ detail: string }>(
      db(),
      "SELECT detail FROM audit_log WHERE action = 'billing.statement_approve' AND target_id = ?",
      [s.sid],
    );
    expect(audit?.detail).not.toContain('ok for May');
  });

  it('refuses a stale revision and an approved statement', async () => {
    const s = await fresh();
    const stale = await post(k, sUrl(s.sid, '/approve'), admin, { revision: 5 });
    expect([stale.status, await codeOf(stale)]).toEqual([409, 'STATEMENT_CONFLICT']);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    const again = await post(k, sUrl(s.sid, '/approve'), admin, { revision: 1 });
    expect([again.status, await codeOf(again)]).toEqual([409, 'STATEMENT_NOT_ACTIONABLE']);
  });

  it('re-rates and stops when today figures differ from what the admin saw', async () => {
    const s = await fresh();
    await run(db(), "UPDATE usage_daily SET quantity = 0 WHERE org_id = ? AND meter = 'emails'", [
      s.orgId,
    ]);
    const res = await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    expect([res.status, await codeOf(res)]).toEqual([409, 'STATEMENT_RERATED']);
    expect(await statusOf(s.sid)).toMatchObject({ status: 'rated', revision: 1 });
    const rerates = await first<{ n: number }>(
      db(),
      "SELECT COUNT(*) AS n FROM billing_statement_actions WHERE statement_id = ? AND action = 'rerate'",
      [s.sid],
    );
    expect(rerates?.n).toBe(1);
    const ok = await post(k, sUrl(s.sid, '/approve'), admin, { revision: 1 });
    expect(ok.status).toBe(200);
  });
});

describe('rerate', () => {
  it('changes nothing when the figures are the same, and bumps the revision when they moved', async () => {
    const s = await fresh();
    const same = await post(k, sUrl(s.sid, '/rerate'), admin, { revision: 0 });
    expect(await same.json()).toMatchObject({ changed: false, revision: 0 });
    await run(db(), "UPDATE usage_daily SET quantity = 0 WHERE org_id = ? AND meter = 'emails'", [
      s.orgId,
    ]);
    const moved = await post(k, sUrl(s.sid, '/rerate'), admin, { revision: 0 });
    expect(await moved.json()).toMatchObject({ changed: true, revision: 1, status: 'rated' });
  });
});

describe('issue', () => {
  it('issues a statement with a total and queues the provider calls in order', async () => {
    const s = await fresh();
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    const res = await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'issued', revision: 2 });
    expect((await statusOf(s.sid))?.issued_at).not.toBeNull();
    const rows = await outbox(s.sid);
    expect(rows.map((r) => r.op)).toEqual(['statement.submit', 'invoice.finalize']);
    expect(rows.every((r) => r.subject_revision === 2)).toBe(true);
    expect(rows[1]?.created_at).toBeGreaterThan(rows[0]?.created_at ?? 0);
  });

  it('pays a zero total at once and queues nothing', async () => {
    const s = await fresh(10_000_000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    const res = await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    expect(await res.json()).toMatchObject({ status: 'paid', totalMinor: 0 });
    const row = await statusOf(s.sid);
    expect(row?.settled_at).not.toBeNull();
    expect(row?.issued_at).not.toBeNull();
    expect(await outbox(s.sid)).toEqual([]);
  });

  it('refuses a statement that is not approved', async () => {
    const s = await fresh();
    const res = await post(k, sUrl(s.sid, '/issue'), admin, { revision: 0 });
    expect([res.status, await codeOf(res)]).toEqual([409, 'STATEMENT_NOT_ACTIONABLE']);
    expect(await outbox(s.sid)).toEqual([]);
  });

  it('replays the same Idempotency-Key without a second issue', async () => {
    const s = await fresh();
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 }, 'same-key');
    const again = await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 }, 'same-key');
    expect(again.status).toBe(200);
    expect(await outbox(s.sid)).toHaveLength(2);
    void jobCtxOf;
  });
});

describe('credit revoke', () => {
  const url = (orgId: string, id: string) =>
    `/api/v1/platform/orgs/${orgId}/billing/credits/${id}/revoke`;
  it('zeroes the balance, marks it revoked and refuses a second revoke', async () => {
    const s = await fresh(5000);
    const id = `cr-${s.orgId}`;
    const res = await post(k, url(s.orgId, id), admin, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ remainingMinor: 0 });
    const row = await first<{ remaining_minor: number; revoked_at: number | null }>(
      db(),
      'SELECT remaining_minor, revoked_at FROM billing_credits WHERE id = ?',
      [id],
    );
    expect(row?.revoked_at).not.toBeNull();
    const again = await post(k, url(s.orgId, id), admin, {});
    expect([again.status, await codeOf(again)]).toEqual([409, 'CREDIT_REVOKED']);
    const miss = await post(k, url(s.orgId, 'nope'), admin, {});
    expect([miss.status, await codeOf(miss)]).toEqual([404, 'CREDIT_NOT_FOUND']);
  });
});
