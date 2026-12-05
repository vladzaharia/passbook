import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { placeHold } from './holds.ts';
import { DAY } from './policy.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';
import { sweepClass } from './sweep.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const db = () => rk.kit.env.DB;
const now = () => rk.kit.clock.now();

async function event(orgId: string, endedDaysAgo: number) {
  const id = rk.kit.ctx.ids.id();
  const at = now();
  await run(
    db(),
    `INSERT INTO scan_events (id, org_id, mode, name, opens_at, closes_at, time_zone, created_at, updated_at)
     VALUES (?, ?, 'live', 'E', ?, ?, 'UTC', ?, ?)`,
    [id, orgId, at - (endedDaysAgo + 1) * DAY, at - endedDaysAgo * DAY, at, at],
  );
  return id;
}
async function gate(
  orgId: string,
  passId: string,
  age: number,
  state: string,
  action: string,
  scope = '',
) {
  const at = now() - age * DAY;
  await run(
    db(),
    `INSERT INTO scan_gates (pass_id, action_id, scope, org_id, mode, template_id, kind, state, count, first_at, last_at, last_scan_id)
     VALUES (?, ?, ?, ?, 'live', 't', 'check_in', ?, 1, ?, ?, 'x')`,
    [passId, action, scope, orgId, state, at, at],
  );
}
async function presence(orgId: string, passId: string, age: number, scope = '') {
  const at = now() - age * DAY;
  await run(
    db(),
    `INSERT INTO scan_presence (pass_id, org_id, scope, state, first_at, last_entry_at, last_scan_id, mode)
     VALUES (?, ?, ?, 'in', ?, ?, 'x', 'live')`,
    [passId, orgId, scope, at, at],
  );
}
const count = async (table: string, passId: string) =>
  (await all(db(), `SELECT 1 FROM ${table} WHERE pass_id = ?`, [passId])).length;
const sweepBoth = async () => {
  for (const table of ['scan_gates', 'scan_presence'] as const) {
    await sweepClass(rk.kit.ctx, 'scans', undefined, table);
    // Idempotent: a second run removes nothing more.
    await sweepClass(rk.kit.ctx, 'scans', undefined, table);
  }
};

describe('scan attendance retention', () => {
  it('old day and ended-event rows go; once, Access and running-event rows stay', async () => {
    const o = await rk.org();
    const p = await rk.kit.pass({ orgId: o.orgId });
    const ended = await event(o.orgId, 3500);
    const running = await event(o.orgId, -1);
    await gate(o.orgId, p.id, 4000, 'in', 'daily', 'day:2015-01-01');
    await gate(o.orgId, p.id, 4000, 'used', 'ended', `event:${ended}`);
    await gate(o.orgId, p.id, 4000, 'in', 'once', '');
    await gate(o.orgId, p.id, 4000, 'in', 'access', '');
    await gate(o.orgId, p.id, 4000, 'in', 'running', `event:${running}`);
    await presence(o.orgId, p.id, 4000, `event:${ended}`);
    await presence(o.orgId, p.id, 4000, `event:${running}`);
    await presence(o.orgId, p.id, 4000, '');
    await sweepBoth();
    const left = await all<{ action_id: string }>(
      db(),
      'SELECT action_id FROM scan_gates WHERE pass_id = ? ORDER BY action_id',
      [p.id],
    );
    expect(left.map((r) => r.action_id)).toEqual(['access', 'once', 'running']);
    const scopes = await all<{ scope: string }>(
      db(),
      'SELECT scope FROM scan_presence WHERE pass_id = ? ORDER BY scope',
      [p.id],
    );
    expect(scopes.map((r) => r.scope).sort()).toEqual(['', `event:${running}`].sort());
  });

  it('fresh rows and held passes stay', async () => {
    const o = await rk.org();
    const [freshP, heldP] = [
      await rk.kit.pass({ orgId: o.orgId }),
      await rk.kit.pass({ orgId: o.orgId }),
    ];
    const ended = await event(o.orgId, 3500);
    await gate(o.orgId, freshP.id, 1, 'in', 'a', 'day:2999-01-01');
    await gate(o.orgId, heldP.id, 4000, 'in', 'a', 'day:2015-01-01');
    await presence(o.orgId, heldP.id, 4000, `event:${ended}`);
    await placeHold(
      rk.kit.ctx,
      o.orgId,
      { passId: heldP.id, reason: 'case' },
      { kind: 'platform', admin: await rk.platform() },
    );
    await sweepBoth();
    expect(await count('scan_gates', freshP.id)).toBe(1);
    expect(await count('scan_gates', heldP.id)).toBe(1);
    expect(await count('scan_presence', heldP.id)).toBe(1);
  });
});
