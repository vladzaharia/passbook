import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { holderQuadCode } from '../passes/rolling-holder.ts';
import { quadLocRefs } from '../passes/rolling-quad.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
// 30 s into a 30 min boundary: the Apple period is 1800 s for every interval.
const BOUNDARY = Math.ceil(TEST_NOW / 1_800_000) * 1_800_000;
const NOW = BOUNDARY + 30_000;
const PERIOD = 1_800_000;
afterEach(() => kit.clock.set(TEST_NOW));

async function setup() {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl] });
  const pass = await kit.scanPass(tpl);
  const rolling = await seedRolling(kit, pass, 600);
  kit.clock.set(NOW);
  return { headers: scanner.headers, tpl, pass, rolling };
}
const typed = (code: string) => ({ code, method: 'manual' });
const markOf = async (passId: string) =>
  (
    await kit.env.DB.prepare('SELECT step FROM pass_rolling_quad_marks WHERE pass_id = ?')
      .bind(passId)
      .first<{ step: number }>()
  )?.step ?? null;

describe('typed rolling QuadCode', () => {
  it('accepts the current step and spends it', async () => {
    const { headers, pass, rolling } = await setup();
    const step = rolling.quadStepAt(NOW);
    const code = await rolling.quadAtStep(step);
    expect((await out(await act(headers, typed(code)))).kind).toBe('ok');
    expect(await markOf(pass.id)).toBe(step);
  });

  it('accepts the previous step', async () => {
    const { headers, pass, rolling } = await setup();
    const step = rolling.quadStepAt(NOW) - 1;
    expect((await out(await act(headers, typed(await rolling.quadAtStep(step))))).kind).toBe('ok');
    expect(await markOf(pass.id)).toBe(step);
  });

  it('refuses two steps back', async () => {
    const { headers, pass, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW) - 2);
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
    expect(await markOf(pass.id)).toBeNull();
  });

  it('refuses a second entry within the same step', async () => {
    const { headers, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    expect((await out(await act(headers, typed(code)))).kind).toBe('ok');
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
    kit.clock.set(NOW + 5_000);
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
  });

  it('works again once the next step opens', async () => {
    const { headers, pass, rolling } = await setup();
    const step = rolling.quadStepAt(NOW);
    expect((await out(await act(headers, typed(await rolling.quadAtStep(step))))).kind).toBe('ok');
    kit.clock.set(NOW + PERIOD);
    // A second visit at the door may be a duplicate warning, never a refusal.
    expect(
      (await out(await act(headers, typed(await rolling.quadAtStep(step + 1))))).kind,
    ).not.toBe('refused');
    expect(await markOf(pass.id)).toBe(step + 1);
  });

  it('fails closed when the pass is re-seeded between the read and the write', async () => {
    const { headers, pass, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    // A new seed changes handle_ref and with it the typed locator: the old code finds nothing.
    await run(
      kit.env.DB,
      'UPDATE pass_rolling SET handle_ref = ?, quad_loc_ref = ? WHERE pass_id = ?',
      ['h1:other', 'other', pass.id],
    );
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
    expect(await markOf(pass.id)).toBeNull();
  });

  it('a re-seed clears the typed mark', async () => {
    const { headers, pass, rolling } = await setup();
    await act(headers, typed(await rolling.quadAtStep(rolling.quadStepAt(NOW))));
    expect(await markOf(pass.id)).not.toBeNull();
    await run(kit.env.DB, 'UPDATE pass_rolling SET handle_ref = ? WHERE pass_id = ?', [
      'h1:new',
      pass.id,
    ]);
    expect(await markOf(pass.id)).toBeNull();
  });

  it('refuses a crowded locator', async () => {
    const { headers, tpl, pass, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    const ref = (
      await kit.env.DB.prepare('SELECT quad_loc_ref AS r FROM pass_rolling WHERE pass_id = ?')
        .bind(pass.id)
        .first<{ r: string }>()
    )?.r;
    for (let i = 0; i < 16; i++) {
      const other = await kit.scanPass(tpl);
      await seedRolling(kit, other, 600);
      await run(kit.env.DB, 'UPDATE pass_rolling SET quad_loc_ref = ? WHERE pass_id = ?', [
        ref ?? '',
        other.id,
      ]);
    }
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
    expect(await markOf(pass.id)).toBeNull();
  });

  it('refuses when two passes match live', async () => {
    const { headers, tpl, pass, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    // The twin shares the first pass's seed material, so locator and live part are the same.
    const twin = await kit.scanPass(tpl);
    await run(
      kit.env.DB,
      `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, quad_loc_ref, quad_loc_version, interval_s, created_at)
       SELECT ?, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, 'h1:twin', quad_loc_ref, quad_loc_version, interval_s, created_at FROM pass_rolling WHERE pass_id = ?`,
      [twin.id, pass.id],
    );
    expect((await out(await act(headers, typed(code)))).kind).not.toBe('ok');
  });

  it('does not find a pass of another org', async () => {
    const { pass, rolling } = await setup();
    const locator = (await rolling.quadAtStep(rolling.quadStepAt(NOW))).slice(0, 4);
    const stored = (
      await kit.env.DB.prepare('SELECT quad_loc_ref AS r FROM pass_rolling WHERE pass_id = ?')
        .bind(pass.id)
        .first<{ r: string }>()
    )?.r;
    expect(await quadLocRefs(kit.env, pass.orgId, pass.mode, locator)).toContain(stored);
    expect(await quadLocRefs(kit.env, 'other-org', pass.mode, locator)).not.toContain(stored);
  });

  it('shows a rolling pass its own code for the holder data', async () => {
    const { pass, rolling } = await setup();
    const shown = await holderQuadCode(kit.ctx, pass);
    expect(shown).toBe(await rolling.quadAtStep(rolling.quadStepAt(NOW)));
  });

  it('two doors racing on one step admit exactly once', async () => {
    const { tpl, headers, pass, rolling } = await setup();
    const second = await kit.scanner({ templateIds: [tpl] });
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    const [a, b] = await Promise.all([
      act(headers, typed(code)).then(out),
      act(second.headers, typed(code)).then(out),
    ]);
    expect([a.kind, b.kind].filter((k) => k === 'ok')).toHaveLength(1);
    expect(await markOf(pass.id)).toBe(rolling.quadStepAt(NOW));
  });

  it('refuses an actor over its miss cap even with the right code, and spends nothing', async () => {
    const { tpl, pass, rolling } = await setup();
    const scanner = await kit.scanner({ templateIds: [tpl] });
    await run(kit.env.DB, 'INSERT INTO counters (key,window_start,count) VALUES (?,?,31)', [
      `scan:miss:${JSON.stringify([pass.orgId, pass.mode, `s:${scanner.id}`])}`,
      NOW - (NOW % 600_000),
    ]);
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    const res = await act(scanner.headers, typed(code));
    expect(res.status).toBe(429);
    expect(await markOf(pass.id)).toBeNull();
  });

  it('a claim that is not acquired leaves the step unspent', async () => {
    const { headers, pass, rolling } = await setup();
    const code = await rolling.quadAtStep(rolling.quadStepAt(NOW));
    const idem = key();
    expect((await out(await act(headers, typed(code), { idempotencyKey: idem }))).kind).toBe('ok');
    await run(kit.env.DB, 'DELETE FROM pass_rolling_quad_marks WHERE pass_id = ?', [pass.id]);
    // The same key again replays the first scan and must not spend the step a second time.
    await act(headers, typed(code), { idempotencyKey: idem });
    expect(await markOf(pass.id)).toBeNull();
  });
});
