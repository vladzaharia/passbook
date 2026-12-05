import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fakeRateLimiter, TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { newPassCode } from '../passes/new-code.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, hashOf, item, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
import { CLAIMED_STAFF_NAME_SQL } from './repo-history-rows.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const rows = (sql: string, params: (string | number)[] = []) =>
  all<Record<string, unknown>>(kit.env.DB, sql, params);

describe('offline sync: claimed staff', () => {
  it('keeps the staff id a door claims when it names staff of the org, and shows it on the scan', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const staff = await kit.staff('door', 'Dana Door');
    const queued = item(pass.scanCode ?? '', { staffId: staff.id });
    const plain = item('NOSUCHCODE');
    expect((await batch(headers, [queued, plain])).status).toBe(200);
    const read = (key: string) =>
      rows('SELECT claimed_staff_id AS c FROM scan_offline_reads WHERE idempotency_key = ?', [key]);
    expect(await read(queued.idempotencyKey)).toEqual([{ c: staff.id }]);
    expect(await read(plain.idempotencyKey)).toEqual([{ c: null }]);
    const [named] = await rows(
      `SELECT ${CLAIMED_STAFF_NAME_SQL} AS n FROM scans s
       WHERE s.id = (SELECT scan_id FROM scan_offline_reads WHERE idempotency_key = ?)`,
      [queued.idempotencyKey],
    );
    expect(named).toEqual({ n: 'Dana Door' });
  });

  it('stores no claim for a staff id that is not in the org', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const queued = item('NOSUCHCODE', { staffId: 'staff-elsewhere' });
    expect((await batch(headers, [queued])).status).toBe(200);
    expect(
      await rows('SELECT claimed_staff_id AS c FROM scan_offline_reads WHERE idempotency_key = ?', [
        queued.idempotencyKey,
      ]),
    ).toEqual([{ c: null }]);
  });
});

describe('offline sync: rate limit', () => {
  it('charges each unrecorded read to RL_SCAN_BATCH and answers what it did, not a 429', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const passes = [await kit.scanPass(tpl), await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const items = passes.map((p) => item(p.scanCode ?? ''));
    const original = kit.env.RL_SCAN_BATCH;
    Object.assign(kit.env, { RL_SCAN_BATCH: fakeRateLimiter({ limit: 2 }) });
    try {
      const res = await batch(headers, items);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: { idempotencyKey: string }[] };
      expect(body.items.map((i) => i.idempotencyKey)).toEqual([
        items[0]?.idempotencyKey,
        items[1]?.idempotencyKey,
      ]);
      // Nothing answered is a 429; a replay of what is recorded is free.
      const again = await batch(headers, [items[0] as never, items[2] as never]);
      expect(again.status).toBe(200);
      expect(((await again.json()) as { items: unknown[] }).items).toHaveLength(1);
      expect((await batch(headers, [items[2] as never])).status).toBe(429);
    } finally {
      Object.assign(kit.env, { RL_SCAN_BATCH: original });
    }
  });

  it('leaves the live scan budget alone', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const passes = [await kit.scanPass(tpl), await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const original = kit.env.RL_SCAN;
    // The guard takes the one this allows; the items are charged elsewhere.
    Object.assign(kit.env, { RL_SCAN: fakeRateLimiter({ limit: 1 }) });
    try {
      expect(
        (
          await batch(
            headers,
            passes.map((p) => item(p.scanCode ?? '')),
          )
        ).status,
      ).toBe(200);
    } finally {
      Object.assign(kit.env, { RL_SCAN: original });
    }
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
    expect(delta.entries).toContainEqual(
      expect.objectContaining({ h: hash, status: 'voided', gone: true }),
    );
  });

  it('stores the hash a door computes for the code a New code replaced, and sends it as gone', async () => {
    const tpl = await ticketTemplate();
    const { headers } = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const old = await hashOf(pass.scanCode ?? '');
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await newPassCode(jobCtxOf({ ctx: kit.ctx }), { type: 'system', id: null }, pass.id, null);
    expect(
      await rows('SELECT old_roster_hash AS h FROM scan_code_rotations WHERE pass_id = ?', [
        pass.id,
      ]),
    ).toEqual([{ h: old }]);
    const delta = (await (await kit.get(headers, `/roster?since=${since}`)).json()) as {
      entries: { h: string; status: string }[];
    };
    expect(delta.entries).toContainEqual(expect.objectContaining({ h: old, status: 'voided' }));
  });
});
