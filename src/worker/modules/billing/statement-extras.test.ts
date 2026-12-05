import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, linesOf, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
const ZONE = 'America/Los_Angeles';

async function eventOrg(month: string, attendees: number, size = 'S') {
  const p = periodOf(month, ZONE);
  const orgId = await billableOrg(rk, p.startMs);
  await seedUsage(rk, orgId, ZONE, month, 3);
  const id = `ev-${orgId}`;
  await run(
    db(),
    `INSERT INTO event_passes (id, org_id, catalog_version, size, status, on_sale_from, starts_at, ends_at, fee_minor,
       accepted_total_minor, created_at, idempotency_key)
     VALUES (?, ?, 1, ?, 'ended', ?, ?, ?, 19900, 19900, 0, ?)`,
    [id, orgId, size, p.startMs, p.startMs + 86_400_000, p.startMs + 3 * 86_400_000, `k-${id}`],
  );
  if (attendees)
    await run(
      db(),
      `INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, ?, ?, ?)`,
      [orgId, `event_attendees:${id}`, `${month}-02`, attendees],
    );
  rk.kit.clock.set(dueAfter(p));
  expect(await closeOne(ctx(), orgId)).toBe('closed');
  const [s] = await statementsOf(rk, orgId);
  return linesOf(rk, s?.id ?? '');
}

describe('event pass attendees past the included count (L5)', () => {
  it('bill their extra blocks in arrears on the statement of the period the event ends', async () => {
    const lines = await eventOrg('2027-04', 1250);
    const extra = lines.filter((l) => l.kind === 'event_pass_extra');
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ timing: 'arrears', amount_minor: 3000 });
    expect(lines.some((l) => l.kind === 'event_pass')).toBe(false);
  });

  it('bill nothing within the included count', async () => {
    const lines = await eventOrg('2027-05', 900);
    expect(lines.some((l) => l.kind.startsWith('event_pass'))).toBe(false);
  });
});

describe('statement lines carry the unit price (L7)', () => {
  it('stores the amount per unit on a counted line', async () => {
    await eventOrg('2027-06', 1250);
    const rows = await all<{ quantity: number; unit_minor: number | null; amount_minor: number }>(
      db(),
      `SELECT quantity, unit_minor, amount_minor FROM billing_statement_lines
       WHERE kind = 'event_pass_extra' AND quantity > 0`,
      [],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.unit_minor).toBe(r.amount_minor / r.quantity);
  });
});
