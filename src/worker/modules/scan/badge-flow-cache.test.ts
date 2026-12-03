import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { guardCacheSize, resetGuardCache } from './guard-cache.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});
beforeEach(resetGuardCache);

const PIN = '482913';
const MIN = 60_000;

/** A person signed in at Low, step-up raised to High, and the guard entry warm (the next request is a hit). */
async function warm() {
  await f.policy('low');
  const p = await f.person(PIN);
  const d = await f.device();
  expect((await f.badge(d, p.read)).status).toBe(200);
  expect((await f.stepUp(d, { pin: PIN })).status).toBe(200);
  expect((await f.poll(d)).status).toBe(200);
  expect(guardCacheSize()).toBeGreaterThan(0);
  return { ...p, d };
}

const scanCount = async () =>
  (await first<{ n: number }>(f.db, 'SELECT COUNT(*) AS n FROM scans'))?.n ?? 0;

describe('a guard cache hit decides step-up and binding from fresh rows', () => {
  it('refuses the step-up after the idle limit', async () => {
    const { d, read } = await warm();
    await run(f.db, 'UPDATE scanners SET staff_step_seen_at = ? WHERE id = ?', [
      f.kit.clock.now() - 16 * MIN,
      d.id,
    ]);
    expect(await (await f.stepUp(d, { read })).json()).toMatchObject({
      code: 'BADGE_PIN_REQUIRED',
    });
  });

  it('ends the binding after the absolute limit', async () => {
    const { d } = await warm();
    await run(f.db, 'UPDATE scanners SET staff_until = ? WHERE id = ?', [
      f.kit.clock.now() - 1,
      d.id,
    ]);
    await f.session(d);
    expect(await f.bound(d)).toMatchObject({ staff_id: null, staff_step_level: null });
  });

  it.each([
    [
      'a PIN reset',
      "UPDATE scan_staff SET pin_hash = 'x', pin_set_at = pin_set_at + 1 WHERE id = ?",
    ],
    ['a role change', "UPDATE scan_staff SET role = 'door' WHERE id = ?"],
    ['a disable', 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?'],
  ])('ends the binding after %s', async (_name, sql) => {
    const { d, staffId } = await warm();
    await run(f.db, sql, [staffId]);
    expect((await f.session(d)).status).toBeLessThan(500);
    expect(await f.bound(d)).toMatchObject({ staff_id: null, staff_step_level: null });
  });

  it('a poll on a hit does not stamp; a user request does', async () => {
    const { d } = await warm();
    const seen = f.kit.clock.now() - 5 * MIN;
    await run(f.db, 'UPDATE scanners SET staff_step_seen_at = ? WHERE id = ?', [seen, d.id]);
    expect((await f.poll(d)).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBe(seen);
    expect((await f.act(d)).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBeGreaterThan(seen);
  });

  it('a stale-guard retry on /actions writes the scan once', async () => {
    const { d } = await warm();
    expect((await f.scanAct(d)).status).toBe(200);
    const before = await scanCount();
    await run(
      f.db,
      `UPDATE scanners SET settings = json_set(settings,'$.lookup',json('false')), updated_at = updated_at + 1
       WHERE id = ?`,
      [d.id],
    );
    expect((await f.scanAct(d)).status).toBe(200);
    expect(await scanCount()).toBe(before + 1);
  });
});
