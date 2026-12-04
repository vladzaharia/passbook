import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { classifyRollingRead, rosterHash } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { rollingMaster } from '../passes/rolling-keys.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
import { readMark } from './repo-rolling-marks.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { type RollingParsed, verifyRollingRead } from './rolling-verify.ts';

beforeAll(setupActionFixture);
// A moment 30 s into a 30 min boundary: every channel's windows are then easy to name.
const BOUNDARY = Math.ceil(TEST_NOW / 1_800_000) * 1_800_000;
const NOW = BOUNDARY + 30_000;
afterEach(() => kit.clock.set(TEST_NOW));

const MIN = 60_000;
const parsed = (code: string) => classifyRollingRead(code) as RollingParsed;
const scope = () => ({ orgId: kit.org.id, mode: 'live' });

async function door(settings: Record<string, unknown> = {}) {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl], settings });
  return { tpl, headers: scanner.headers };
}

async function seededPass(tpl: string, seed?: string) {
  const pass = await kit.scanPass(tpl);
  return { pass, rolling: await seedRolling(kit, pass, 600, seed) };
}

describe('windows per channel', () => {
  async function verdictAt(channel: 'G' | 'S' | 'A' | 'W', stepOffset: number) {
    const { tpl } = await door();
    const { rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    const step = rolling.stepAt(channel, NOW) + stepOffset;
    const code = await rolling.codeAtStep(channel, step);
    return (await verifyRollingRead(kit.ctx, scope(), parsed(code), 'access', NOW)).ok;
  }

  // D10 leeway at 600 s is one whole step each side (rollingLeewaySteps).
  it('G and W take one step either side of this one, nothing further', async () => {
    for (const ch of ['G', 'W'] as const) {
      expect(await verdictAt(ch, 0)).toBe(true);
      expect(await verdictAt(ch, -1)).toBe(true);
      expect(await verdictAt(ch, -2)).toBe(false);
      expect(await verdictAt(ch, 1)).toBe(true);
      expect(await verdictAt(ch, 2)).toBe(false);
    }
  });

  it('A and S take the last three half-hour periods', async () => {
    for (const ch of ['A', 'S'] as const) {
      expect(await verdictAt(ch, 0)).toBe(true);
      expect(await verdictAt(ch, -2)).toBe(true);
      expect(await verdictAt(ch, -3)).toBe(false);
      expect(await verdictAt(ch, 1)).toBe(false);
    }
  });

  it('refuses W as a credential and never finds another org', async () => {
    const { tpl } = await door();
    const { rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    const w = parsed(await rolling.code('W', NOW));
    expect(await verifyRollingRead(kit.ctx, scope(), w, 'credential', NOW)).toEqual({
      ok: false,
      reason: 'portal',
    });
    const g = parsed(await rolling.code('G', NOW));
    expect(
      await verifyRollingRead(kit.ctx, { orgId: 'other-org', mode: 'live' }, g, 'access', NOW),
    ).toEqual({ ok: false, reason: 'not_found' });
  });

  it('does not find a pass that is no longer active', async () => {
    const { tpl } = await door();
    const { pass, rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    const g = parsed(await rolling.code('G', NOW));
    expect((await verifyRollingRead(kit.ctx, scope(), g, 'access', NOW)).ok).toBe(false);
  });
});

describe('a door read', () => {
  it('checks in and raises the mark; a credential use of that step is then refused, the next step passes', async () => {
    const { headers, tpl } = await door();
    const { pass, rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    const code = await rolling.code('G', NOW);
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
    const step = rolling.stepAt('G', NOW);
    expect(await readMark(kit.env.DB, pass.id, 'G')).toBe(step);
    const g = parsed(code);
    expect(await verifyRollingRead(kit.ctx, scope(), g, 'credential', NOW)).toMatchObject({
      ok: false,
      reason: 'used',
    });
    // A replay at the door is the door's own outcome, never a second check-in.
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('heads_up');
    // The next step, once the clock reaches it, passes as a credential.
    kit.clock.set(NOW + 10 * MIN);
    const next = parsed(await rolling.code('G'));
    expect(
      await verifyRollingRead(kit.ctx, scope(), next, 'credential', kit.clock.now()),
    ).toMatchObject({ ok: true, step: step + 1 });
  });

  it('refuses a code outside its window and raises nothing', async () => {
    const { headers, tpl } = await door();
    const { pass, rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    const stale = await rolling.codeAtStep('G', rolling.stepAt('G', NOW) - 3);
    expect((await out(await act(headers, { code: stale, method: 'camera' }))).kind).not.toBe('ok');
    expect(await readMark(kit.env.DB, pass.id, 'G')).toBeNull();
  });
});

describe('offline', () => {
  it('counts a rolling read as static and flags a queued value that did not hold at its time', async () => {
    const { headers, tpl } = await door(LIST);
    const { pass, rolling } = await seededPass(tpl);
    kit.clock.set(NOW);
    const old = await rolling.codeAtStep('G', rolling.stepAt('G', NOW) - 5);
    const [only] = (await batchOf(await batch(headers, [item(old, { clientTs: NOW })]))).items;
    expect(only?.outcome).toMatchObject({ reason: 'rolling_failed' });
    expect(await readMark(kit.env.DB, pass.id, 'G')).toBeNull();
  });

  it('accepts a queued value that holds at the time it is taken', async () => {
    const { headers, tpl } = await door(LIST);
    const { rolling } = await seededPass(tpl);
    kit.clock.set(NOW + 30_000);
    const code = await rolling.code('G', NOW);
    const [only] = (await batchOf(await batch(headers, [item(code, { clientTs: NOW })]))).items;
    expect(only?.outcome.reason).not.toBe('rolling_failed');
  });

  describe('a read synced late', () => {
    const HOUR = 60 * MIN;
    async function synced(channel: 'G' | 'A', clientTs: number, mintedAt: number, seenAt: number) {
      const { headers, tpl } = await door(LIST);
      const { rolling } = await seededPass(tpl);
      const code = await rolling.code(channel, mintedAt);
      kit.clock.set(NOW + 2 * HOUR);
      await run(kit.env.DB, 'UPDATE scanners SET contact_at = ? WHERE org_id = ?', [
        seenAt,
        kit.org.id,
      ]);
      const [only] = (await batchOf(await batch(headers, [item(code, { clientTs })]))).items;
      return only?.outcome.reason;
    }

    it('verifies at its own time when the date lies after the door last made contact', async () => {
      for (const ch of ['G', 'A'] as const)
        expect(await synced(ch, NOW, NOW, NOW - MIN)).not.toBe('rolling_failed');
    });

    it('is checked at server time when dated in the future beyond the slack or before the floor', async () => {
      const later = NOW + 2 * HOUR;
      expect(await synced('G', later + 10 * MIN, NOW, later - MIN)).toBe('rolling_failed');
      expect(await synced('G', NOW, NOW, later - MIN + 30 * MIN)).toBe('rolling_failed');
    });
  });

  it('lists the handle in the roster, hashed', async () => {
    const { headers, tpl } = await door(LIST);
    const { rolling } = await seededPass(tpl);
    const hashes = (await rosterOf(headers)).entries.map((e) => e.h);
    expect(hashes).toContain(await rosterHash(rolling.handle));
  });
});

describe('what leaves the server', () => {
  it('no seed, handle, master, reference or non-G key appears in any response', async () => {
    const SEED = 'rolling-canary-seed-0123456789ab';
    const { headers, tpl } = await door(LIST);
    const { rolling } = await seededPass(tpl, SEED);
    kit.clock.set(NOW);
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    const code = await rolling.code('G', NOW);
    const bodies = [
      await (await act(headers, { code, method: 'camera' })).text(),
      await (await act(headers, { code, method: 'camera' })).text(),
      await (await batch(headers, [item(code, { clientTs: NOW })])).text(),
      await (await kit.get(headers, '/roster')).text(),
    ];
    const ring = await loadKekRing(kit.env);
    const master = hex(await rollingMaster(kit.env, ring.current));
    const secrets = [
      SEED,
      rolling.handle,
      rolling.handleRef,
      'h1:',
      ...(await Promise.all(
        (['S', 'A', 'W'] as const).map(async (c) => hex(await rolling.keyOf(c))),
      )),
      hex(await rolling.keyOf('G')),
      master,
    ];
    for (const body of bodies) for (const s of secrets) expect(body).not.toContain(s);
  });
});
