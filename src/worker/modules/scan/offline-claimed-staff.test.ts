import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fakeRateLimiter, TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, hashOf, item, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const rows = (sql: string, params: (string | number)[] = []) =>
  all<Record<string, unknown>>(kit.env.DB, sql, params);

describe('offline sync: claimed staff', () => {
  it('keeps the staff id a door claims on the offline read', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const queued = item(pass.scanCode ?? '', { staffId: 'staff-claimed' });
    const plain = item('NOSUCHCODE');
    expect((await batch(headers, [queued, plain])).status).toBe(200);
    const read = (key: string) =>
      rows('SELECT claimed_staff_id AS c FROM scan_offline_reads WHERE idempotency_key = ?', [key]);
    expect(await read(queued.idempotencyKey)).toEqual([{ c: 'staff-claimed' }]);
    expect(await read(plain.idempotencyKey)).toEqual([{ c: null }]);
  });
});

describe('offline sync: rate limit', () => {
  it('charges each item after the first, so one hit cannot carry a whole batch', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const passes = [await kit.scanPass(tpl), await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const items = passes.map((p) => item(p.scanCode ?? ''));
    const original = kit.env.RL_SCAN;
    // The guard takes one; the second item takes the second; the third is refused.
    Object.assign(kit.env, { RL_SCAN: fakeRateLimiter({ limit: 2 }) });
    try {
      expect((await batch(headers, items)).status).toBe(429);
    } finally {
      Object.assign(kit.env, { RL_SCAN: original });
    }
    const done = await rows(
      'SELECT idempotency_key AS k FROM scan_offline_reads WHERE org_id = ?',
      [kit.org.id],
    );
    const keys = done.map((r) => r.k);
    expect(keys).toContain(items[0]?.idempotencyKey);
    expect(keys).toContain(items[1]?.idempotencyKey);
    expect(keys).not.toContain(items[2]?.idempotencyKey);
  });
});

describe('offline roster delta: codes taken back', () => {
  it('sends a rotated scan code as gone', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const old = await hashOf('the code before the rotation');
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await run(
      kit.env.DB,
      `INSERT INTO scan_code_rotations (pass_id, org_id, mode, old_code_hash, new_version, rotated_at, actor_type, old_roster_hash)
       VALUES (?, ?, ?, ?, (SELECT version + 1 FROM passes WHERE id = ?), ?, 'system', ?)`,
      [pass.id, kit.org.id, 'live', await sha256Hex('old'), pass.id, kit.clock.now(), old],
    );
    await run(kit.env.DB, 'UPDATE passes SET modified_at = ? WHERE id = ?', [
      kit.clock.now(),
      pass.id,
    ]);
    const delta = await (await kit.get(headers, `/roster?since=${since}`)).json();
    expect((delta as { entries: { h: string; status: string }[] }).entries).toContainEqual(
      expect.objectContaining({ h: old, status: 'voided' }),
    );
  });

  it('sends a pass that left the event filter as gone', async () => {
    const tpl = await ticketTemplate();
    const event = await kit.event({ templateIds: [tpl] });
    await run(kit.env.DB, 'UPDATE scan_events SET match_input=?, match_values=? WHERE id=?', [
      'tier',
      JSON.stringify(['gold']),
      event.id,
    ]);
    const { headers } = await kit.scanner({
      eventId: event.id,
      templateIds: [tpl],
      settings: LIST,
    });
    const pass = await kit.scanPass(tpl, { tier: 'gold' });
    const hash = await hashOf(pass.scanCode ?? '');
    expect((await rosterOf(headers)).entries).toContainEqual(
      expect.objectContaining({ h: hash, status: 'active' }),
    );
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await run(
      kit.env.DB,
      `UPDATE passes SET personalization=json_set(personalization, '$.tier', 'silver'), modified_at=? WHERE id=?`,
      [kit.clock.now(), pass.id],
    );
    const delta = (await (await kit.get(headers, `/roster?since=${since}`)).json()) as {
      entries: { h: string; status: string }[];
    };
    expect(delta.entries).toContainEqual(expect.objectContaining({ h: hash, status: 'voided' }));
  });
});
