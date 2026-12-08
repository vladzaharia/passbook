import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { guestTextOfPass } from './guest-text.ts';
import { setup } from './reset-guest-test-fixtures.ts';

describe('QuadCode reset and guest codes', () => {
  it('moves live guest codes on, counts them exactly, and leaves the other mode alone', async () => {
    const t = await setup();
    const issued = [];
    for (let i = 0; i < 12; i += 1) issued.push(await t.guest());
    const other = await t.guest('test');
    expect(await t.screenOf(issued[0]?.code as string)).toBe('choose');
    t.kit.clock.advance(1000);
    const run = await t.start();
    expect(run.total).toBe(12);
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.screenOf(issued[0]?.code as string)).toBe('see_desk');
    for (const { pass, code } of issued) {
      const next = (await guestTextOfPass(t.kit.ctx, pass)) as string;
      expect(next).not.toBe(code);
      expect(await t.screenOf(next)).toBe('choose');
      expect(await t.live(pass.id)).toEqual([{ gen: 2 }]);
    }
    expect(await t.live(other.pass.id)).toEqual([{ gen: 1 }]);
    expect(await t.row(run.id)).toMatchObject({ total: 12, done: 12, failed: 0 });
    expect((await t.row(run.id))?.finished_at).not.toBeNull();
  });

  it('does not move a code twice when the run starts over from its first page', async () => {
    const t = await setup();
    const a = await t.guest();
    t.kit.clock.advance(1000);
    const started = t.kit.clock.now();
    const run = await t.start();
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.live(a.pass.id)).toEqual([{ gen: 2 }]);
    expect(run.total).toBe(1);
    // A second run that carries the first one's start (a restart of it) finds no old row to move.
    const again = await t.start(undefined, started);
    t.kit.clock.advance(1000);
    await t.drain();
    expect((await t.row(again.id))?.finished_at).not.toBeNull();
    expect(await t.live(a.pass.id)).toEqual([{ gen: 2 }]);
  });

  it('keeps a revoked or expired guest code dead', async () => {
    const t = await setup();
    const revoked = await t.guest();
    const expired = await t.guest();
    const live = await t.guest();
    await run(
      t.kit.env.DB,
      "UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ? AND source = 'guest'",
      [t.kit.clock.now(), revoked.pass.id],
    );
    await run(
      t.kit.env.DB,
      "UPDATE pass_quad_codes SET expires_at = ? WHERE pass_id = ? AND source = 'guest'",
      [t.kit.clock.now() + 500, expired.pass.id],
    );
    t.kit.clock.advance(2000);
    const started = await t.start();
    expect(started.total).toBe(1);
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.live(revoked.pass.id)).toEqual([]);
    expect(await t.live(expired.pass.id)).toEqual([{ gen: 1 }]);
    expect(await t.screenOf(revoked.code)).toBe('see_desk');
    expect(await t.screenOf(expired.code)).toBe('see_desk');
    expect(await t.live(live.pass.id)).toEqual([{ gen: 2 }]);
  });
});
