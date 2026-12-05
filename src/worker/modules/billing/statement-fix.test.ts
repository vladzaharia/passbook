import { beforeAll, describe, expect, it } from 'vitest';
import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { periodRow } from './repo-periods.ts';
import { lateAdjustments } from './service-statements.ts';
import { get, type Kit, kit, post, ratedStatement, root, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
let admin: Record<string, string>;
beforeAll(async () => {
  k = await kit();
}, 30_000);
async function fresh(creditMinor = 0) {
  const s = await ratedStatement(k, creditMinor);
  admin = await root(k);
  return s;
}
const db = () => k.rk.kit.env.DB;
const codeOf = async (r: Response) => ((await r.json()) as { code: string }).code;
const state = (sid: string) =>
  first<{ status: string; revision: number }>(
    db(),
    'SELECT status, revision FROM billing_statements WHERE id = ?',
    [sid],
  );
const credit = (orgId: string) =>
  first<{ remaining_minor: number; revoked_at: number | null }>(
    db(),
    'SELECT remaining_minor, revoked_at FROM billing_credits WHERE id = ?',
    [`cr-${orgId}`],
  );
const applied = (sid: string) =>
  all<{ state: string; reversed_by: string | null }>(
    db(),
    'SELECT state, reversed_by FROM billing_credit_applications WHERE statement_id = ?',
    [sid],
  );
const outbox = (sid: string) =>
  all<{ op: string }>(
    db(),
    'SELECT op FROM billing_outbox WHERE subject_id = ? ORDER BY created_at',
    [sid],
  );
const voidIt = (sid: string, revision: number, reason = 'duplicate') =>
  post(k, sUrl(sid, '/void'), admin, { revision, reason });
const reissue = (sid: string, revision: number) =>
  post(k, sUrl(sid, '/reissue'), admin, { revision });

describe('void', () => {
  it('voids a rated statement and gives its credit back', async () => {
    const s = await fresh(5000);
    expect((await credit(s.orgId))?.remaining_minor).toBe(0);
    const res = await voidIt(s.sid, 0);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'void', revision: 1 });
    expect((await credit(s.orgId))?.remaining_minor).toBe(5000);
    expect(await applied(s.sid)).toEqual([{ state: 'reversed', reversed_by: 'void' }]);
    expect(await outbox(s.sid)).toEqual([]);
    const row = await first<{ reason: string; fact_key: string }>(
      db(),
      "SELECT reason, fact_key FROM billing_statement_actions WHERE statement_id = ? AND action = 'void'",
      [s.sid],
    );
    expect(row).toEqual({ reason: 'duplicate', fact_key: 'void' });
  });

  it('voids an approved statement', async () => {
    const s = await fresh(5000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    expect((await voidIt(s.sid, 1)).status).toBe(200);
    expect((await credit(s.orgId))?.remaining_minor).toBe(5000);
    expect(await state(s.sid)).toEqual({ status: 'void', revision: 2 });
  });

  it('voids an issued statement, gives credit back and queues the provider void', async () => {
    const s = await fresh(5000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    const res = await voidIt(s.sid, 2, 'wrong_figures');
    expect(res.status).toBe(200);
    expect((await credit(s.orgId))?.remaining_minor).toBe(5000);
    expect((await outbox(s.sid)).map((o) => o.op).sort()).toEqual([
      'invoice.finalize',
      'invoice.void',
      'statement.submit',
    ]);
  });

  it('voids an uncollectible statement', async () => {
    const s = await fresh(5000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    await run(db(), "UPDATE billing_statements SET status = 'uncollectible' WHERE id = ?", [s.sid]);
    const row = await state(s.sid);
    expect((await voidIt(s.sid, row?.revision ?? 0)).status).toBe(200);
    expect((await outbox(s.sid)).map((o) => o.op)).toContain('invoice.void');
  });

  it('leaves a revoked credit at zero', async () => {
    const s = await fresh(5000);
    const revoke = await post(
      k,
      `/api/v1/platform/orgs/${s.orgId}/billing/credits/cr-${s.orgId}/revoke`,
      admin,
      {},
    );
    expect(revoke.status).toBe(200);
    expect((await voidIt(s.sid, 0)).status).toBe(200);
    expect(await credit(s.orgId)).toMatchObject({ remaining_minor: 0 });
    expect((await credit(s.orgId))?.revoked_at).not.toBeNull();
    expect(await applied(s.sid)).toEqual([{ state: 'reversed', reversed_by: 'void' }]);
  });

  it('refuses a paid statement and a stale revision, and needs a note for other', async () => {
    const s = await fresh(10_000_000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    const paid = await voidIt(s.sid, 2);
    expect([paid.status, await codeOf(paid)]).toEqual([409, 'STATEMENT_PAID']);
    const t = await fresh();
    const stale = await voidIt(t.sid, 5);
    expect([stale.status, await codeOf(stale)]).toEqual([409, 'STATEMENT_CONFLICT']);
    expect((await voidIt(t.sid, 0, 'other')).status).toBe(422);
    expect(await state(t.sid)).toEqual({ status: 'rated', revision: 0 });
  });
});

describe('reissue', () => {
  const sourceOf = (id: string) =>
    first<{ id: string; status: string; reissue: number; total_minor: number }>(
      db(),
      'SELECT id, status, reissue, total_minor FROM billing_statements WHERE replaces_id = ?',
      [id],
    );

  it('voids a period statement and replaces it with a rated one that holds the credit', async () => {
    const s = await fresh(5000);
    const res = await reissue(s.sid, 0);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(res.status).toBe(200);
    expect(body.id).not.toBe(s.sid);
    expect(await state(s.sid)).toEqual({ status: 'void', revision: 1 });
    const next = await sourceOf(s.sid);
    expect(next).toMatchObject({ id: body.id, status: 'rated', reissue: 1 });
    expect((await credit(s.orgId))?.remaining_minor).toBe(0);
    expect(await applied(s.sid)).toEqual([{ state: 'reversed', reversed_by: 'void' }]);
    expect(await applied(body.id)).toEqual([{ state: 'applied', reversed_by: null }]);
    const act = await first<{ related_id: string }>(
      db(),
      "SELECT related_id FROM billing_statement_actions WHERE statement_id = ? AND action = 'reissue'",
      [s.sid],
    );
    expect(act?.related_id).toBe(body.id);
  });

  it('refuses a second reissue of one source', async () => {
    const s = await fresh();
    expect((await reissue(s.sid, 0)).status).toBe(200);
    const again = await reissue(s.sid, 1);
    expect([again.status, await codeOf(again)]).toEqual([409, 'STATEMENT_REISSUED']);
  });

  it('refuses a paid statement', async () => {
    const s = await fresh(10_000_000);
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    await post(k, sUrl(s.sid, '/issue'), admin, { revision: 1 });
    const res = await reissue(s.sid, 2);
    expect([res.status, await codeOf(res)]).toEqual([409, 'STATEMENT_PAID']);
  });

  it('reissues an already void statement without a second void', async () => {
    const s = await fresh(5000);
    await voidIt(s.sid, 0);
    const res = await reissue(s.sid, 1);
    expect(res.status).toBe(200);
    expect(await state(s.sid)).toEqual({ status: 'void', revision: 1 });
    expect((await credit(s.orgId))?.remaining_minor).toBe(0);
  });

  it('gives an approved and issued reissue the same road as any statement', async () => {
    const s = await fresh();
    const body = (await (await reissue(s.sid, 0)).json()) as PlatformStatementDetailDto;
    expect((await post(k, sUrl(body.id, '/approve'), admin, { revision: 0 })).status).toBe(200);
    const issued = await post(k, sUrl(body.id, '/issue'), admin, { revision: 1 });
    expect(await issued.json()).toMatchObject({ status: 'issued' });
  });

  it('carries the adjustments of an approved source', async () => {
    const s = await fresh();
    await post(k, sUrl(s.sid, '/approve'), admin, { revision: 0 });
    const src = (await (await get(k, sUrl(s.sid), admin)).json()) as PlatformStatementDetailDto;
    const res = await reissue(s.sid, 1);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body.totalMinor).toBe(src.totalMinor);
    expect(body.lines.length).toBe(src.lines.length);
  });

  it.each(['final', 'one_off'] as const)('copies a %s statement exactly', async (kind) => {
    const { orgId } = await fresh();
    const id = `${kind}-src`;
    await run(
      db(),
      `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, status, period_start_ms, period_end_ms,
         time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
         evidence_json, rated_at, created_at)
       VALUES (?, ?, ?, '2031-01', 0, 'rated', 10, 20, 'UTC', 1, 4900, 0, 4900, ?, 1, '{"creditsLeft":[]}', 0, 0)`,
      [id, orgId, kind, 'e'.repeat(64)],
    );
    await run(
      db(),
      `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
         plan_id, amount_minor, covers_start_ms, covers_end_ms)
       VALUES (?, ?, ?, 0, 0, 'plan', 'arrears', 'starter', 4900, 10, 20)`,
      [`${id}-l`, id, orgId],
    );
    const res = await reissue(id, 0);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body).toMatchObject({ kind, status: 'rated', totalMinor: 4900 });
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0]).toMatchObject({ kind: 'plan', amountMinor: 4900, coversStartMs: 10 });
    expect(await state(id)).toEqual({ status: 'void', revision: 1 });
  });

  it('skips the voided statement when the next close looks for late usage', async () => {
    const s = await fresh();
    await reissue(s.sid, 0);
    await run(
      db(),
      "UPDATE usage_daily SET quantity = quantity + 500000 WHERE org_id = ? AND meter = 'emails'",
      [s.orgId],
    );
    const prev = await periodRow(db(), s.orgId, s.period.startMs);
    if (!prev) throw new Error('period missing');
    expect(await lateAdjustments(jobCtxOf(k.rk.kit), s.orgId, prev)).toEqual([]);
  });
});

describe('the credit ledger', () => {
  const holds = async (orgId: string, step: string) => {
    const rows = await all<{ remaining_minor: number; amount_minor: number; held: number }>(
      db(),
      `SELECT c.remaining_minor, c.amount_minor,
         COALESCE((SELECT SUM(a.amount_minor) FROM billing_credit_applications a
                    WHERE a.credit_id = c.id AND a.state = 'applied'), 0) AS held
       FROM billing_credits c WHERE c.org_id = ? AND c.revoked_at IS NULL`,
      [orgId],
    );
    for (const c of rows) expect(c.remaining_minor, step).toBe(c.amount_minor - c.held);
  };

  it('keeps remaining = amount - applied through reissues and voids', async () => {
    const s = await fresh(5000);
    await holds(s.orgId, 'rated');
    const first_ = (await (await reissue(s.sid, 0)).json()) as PlatformStatementDetailDto;
    await holds(s.orgId, 'reissued');
    expect((await post(k, sUrl(first_.id, '/approve'), admin, { revision: 0 })).status).toBe(200);
    await holds(s.orgId, 'approved');
    const second = (await (await reissue(first_.id, 1)).json()) as PlatformStatementDetailDto;
    await holds(s.orgId, 'reissued approved');
    expect((await voidIt(second.id, 0)).status).toBe(200);
    await holds(s.orgId, 'voided');
    expect((await credit(s.orgId))?.remaining_minor).toBe(5000);
  });

  const heldOf = async (sid: string) =>
    (
      await first<{ n: number }>(
        db(),
        "SELECT COALESCE(SUM(amount_minor), 0) AS n FROM billing_credit_applications WHERE statement_id = ? AND state = 'applied'",
        [sid],
      )
    )?.n ?? 0;

  it('a reissue that spends less returns the difference and one that spends more takes it', async () => {
    const s = await fresh(10_000_000);
    const setEmails = (n: number) =>
      run(db(), "UPDATE usage_daily SET quantity = ? WHERE org_id = ? AND meter = 'emails'", [
        n,
        s.orgId,
      ]);
    const full = await heldOf(s.sid);
    await setEmails(5000);
    const lessBody = (await (await reissue(s.sid, 0)).json()) as PlatformStatementDetailDto;
    const less = await heldOf(lessBody.id);
    expect(less).toBeLessThan(full);
    expect((await credit(s.orgId))?.remaining_minor).toBe(10_000_000 - less);
    expect(await heldOf(s.sid)).toBe(0);
    await setEmails(20_000);
    const moreBody = (await (await reissue(lessBody.id, 0)).json()) as PlatformStatementDetailDto;
    const more = await heldOf(moreBody.id);
    expect(more).toBe(full);
    expect((await credit(s.orgId))?.remaining_minor).toBe(10_000_000 - more);
    expect(await heldOf(lessBody.id)).toBe(0);
    await holds(s.orgId, 'netted');
  });

  it('gives nothing back to a revoked credit on reissue', async () => {
    const s = await fresh(10_000_000);
    await run(db(), 'UPDATE billing_credits SET remaining_minor = 0 WHERE id = ?', [
      `cr-${s.orgId}`,
    ]);
    await run(db(), "UPDATE billing_credits SET revoked_at = 1, revoked_by = 'u' WHERE id = ?", [
      `cr-${s.orgId}`,
    ]);
    const res = await reissue(s.sid, 0);
    expect(res.status).toBe(200);
    expect(await credit(s.orgId)).toMatchObject({ remaining_minor: 0 });
    expect(await applied(s.sid)).toEqual([{ state: 'reversed', reversed_by: 'void' }]);
  });
});
