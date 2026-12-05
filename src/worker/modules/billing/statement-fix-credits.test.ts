import { beforeAll, describe, expect, it } from 'vitest';
import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, kit, post, ratedStatement, root, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);
const db = () => k.rk.kit.env.DB;

/** A final statement of 4900 with a credit line of 1000, rated when the credit held 5000. */
async function finalWithCredit(tag: string) {
  const { orgId } = await ratedStatement(k, 0);
  const admin = await root(k);
  const credit = `cr-${tag}`;
  const sid = `final-${tag}`;
  await run(
    db(),
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
     VALUES (?, ?, 5000, 4000, 'goodwill', 'n', ?, 'user', 'u', 0, 0)`,
    [credit, orgId, `k-${tag}`],
  );
  await run(
    db(),
    `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, status, period_start_ms, period_end_ms,
       time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
       evidence_json, rated_at, created_at)
     VALUES (?, ?, 'final', ?, 0, 'rated', 10, 20, 'UTC', 1, 4900, -1000, 3900, ?, 1, ?, 0, 0)`,
    [
      sid,
      orgId,
      `2032-${tag}`,
      tag.padEnd(64, 'f'),
      JSON.stringify({ creditsLeft: [{ id: credit, amountMinor: 4000 }] }),
    ],
  );
  await run(
    db(),
    `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
       plan_id, amount_minor, covers_start_ms, covers_end_ms, source_kind, source_id)
     VALUES (?, ?, ?, 0, 0, 'plan', 'arrears', 'starter', 4900, 10, 20, NULL, NULL),
            (?, ?, ?, 0, 1, 'credit', 'arrears', NULL, -1000, 10, 20, 'credit', ?)`,
    [`${sid}-p`, sid, orgId, `${sid}-c`, sid, orgId, credit],
  );
  return { orgId, admin, sid, credit };
}

const remaining = (id: string) =>
  first<{ remaining_minor: number }>(
    db(),
    'SELECT remaining_minor FROM billing_credits WHERE id = ?',
    [id],
  );
const reissue = (s: { sid: string; admin: Record<string, string> }) =>
  post(k, sUrl(s.sid, '/reissue'), s.admin, { revision: 0 });

describe('reissue of a final statement after its credit moved', () => {
  it('a spend elsewhere since rating: the copy takes from the balance now', async () => {
    const s = await finalWithCredit('spend');
    await run(db(), 'UPDATE billing_credits SET remaining_minor = 2000 WHERE id = ?', [s.credit]);
    const res = await reissue(s);
    expect(res.status).toBe(200);
    expect(((await res.json()) as PlatformStatementDetailDto).totalMinor).toBe(3900);
    expect(await remaining(s.credit)).toEqual({ remaining_minor: 1000 });
  });

  it('a credit spent below the line: the line shrinks and the total rises', async () => {
    const s = await finalWithCredit('short');
    await run(db(), 'UPDATE billing_credits SET remaining_minor = 400 WHERE id = ?', [s.credit]);
    const res = await reissue(s);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body.totalMinor).toBe(4500);
    expect(await remaining(s.credit)).toEqual({ remaining_minor: 0 });
  });

  it('a revoked credit: the copy has no credit line', async () => {
    const s = await finalWithCredit('revoked');
    await run(db(), 'UPDATE billing_credits SET remaining_minor = 0 WHERE id = ?', [s.credit]);
    await run(db(), "UPDATE billing_credits SET revoked_at = 1, revoked_by = 'u' WHERE id = ?", [
      s.credit,
    ]);
    const res = await reissue(s);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PlatformStatementDetailDto;
    expect(body.totalMinor).toBe(4900);
    expect(body.lines.filter((l) => l.kind === 'credit')).toHaveLength(0);
  });
});
