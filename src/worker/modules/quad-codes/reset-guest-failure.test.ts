import { describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { resetGuestPage } from './reset-guest.ts';
import { setup } from './reset-guest-test-fixtures.ts';

const state = vi.hoisted(() => ({
  armed: false,
  failPublish: false,
  published: [] as string[],
  poison: 0,
  poisonPass: '',
  takenRef: '',
}));
vi.mock('../passes/publish.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../passes/publish.ts')>();
  return {
    ...real,
    publishPass: async (...args: Parameters<typeof real.publishPass>) => {
      if (!state.armed) return real.publishPass(...args);
      if (state.failPublish) throw new Error('publish down');
      state.published.push(args[1].passId);
      return real.publishPass(...args);
    },
  };
});
vi.mock('./guest-rotate.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./guest-rotate.ts')>();
  return {
    ...real,
    planGuestRotation: async (...args: Parameters<typeof real.planGuestRotation>) => {
      const rotation = await real.planGuestRotation(...args);
      if (state.poison > 0 && rotation?.plan && args[1].id === state.poisonPass) {
        state.poison -= 1;
        // A reference another code already holds: the unique index refuses the batch.
        return { ...rotation, plan: { ...rotation.plan, ref: state.takenRef } };
      }
      return rotation;
    },
  };
});

const orgRows = (db: D1Database, passId: string) =>
  all<{ gen: number; retired: number }>(
    db,
    "SELECT gen, retired_at IS NOT NULL AS retired FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' ORDER BY gen",
    [passId],
  );

function reset() {
  state.armed = true;
  state.failPublish = false;
  state.published = [];
  state.poison = 0;
}

describe('QuadCode reset and guest codes: resume and failure', () => {
  it('resumes a page that stopped after its swaps: no second rotation, every pass republished', async () => {
    reset();
    const t = await setup();
    const issued = [];
    for (let i = 0; i < 12; i += 1) issued.push(await t.guest());
    t.kit.clock.advance(1000);
    const startedAt = t.kit.clock.now();
    state.published = [];
    const started = await t.start();
    t.kit.clock.advance(1000);
    // The first page commits its swaps and stops before the wallet copies are rebuilt.
    state.failPublish = true;
    const stopped = await resetGuestPage(t.queued, t.kit.org.id, 'live', startedAt, '');
    expect(stopped).toMatchObject({ rows: 10, failed: 10 });
    state.failPublish = false;
    for (const { pass } of issued) expect((await t.live(pass.id)).length).toBeLessThanOrEqual(1);
    await t.drain();
    expect(await t.row(started.id)).toMatchObject({ total: 12, done: 12, failed: 0 });
    expect((await t.row(started.id))?.finished_at).not.toBeNull();
    for (const { pass } of issued) {
      expect(await t.live(pass.id)).toEqual([{ gen: 2 }]);
      // One new row, never a third generation: the pass's own first row, the minted one, the run's.
      expect(await orgRows(t.kit.env.DB, pass.id)).toEqual([
        { gen: 0, retired: 1 },
        { gen: 1, retired: 1 },
        { gen: 2, retired: 0 },
      ]);
    }
    expect([...new Set(state.published)].sort()).toEqual(issued.map((i) => i.pass.id).sort());
  });

  it('counts a failed republish in failed', async () => {
    reset();
    const t = await setup();
    await t.guest();
    await t.guest();
    t.kit.clock.advance(1000);
    state.published = [];
    const started = await t.start();
    t.kit.clock.advance(1000);
    state.failPublish = true;
    await t.drain();
    expect(await t.row(started.id)).toMatchObject({ total: 2, done: 2, failed: 2 });
  });

  it('retries a collision once and moves the code on', async () => {
    reset();
    const t = await setup();
    const a = await t.guest();
    const b = await t.guest();
    t.kit.clock.advance(1000);
    state.published = [];
    const started = await t.start();
    state.takenRef =
      (
        await first<{ quad_ref: string }>(
          t.kit.env.DB,
          "SELECT quad_ref FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest'",
          [b.pass.id],
        )
      )?.quad_ref ?? '';
    state.poison = 1;
    state.poisonPass = a.pass.id;
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.row(started.id)).toMatchObject({ done: 2, failed: 0 });
    expect(await t.live(a.pass.id)).toEqual([{ gen: 2 }]);
    expect(await t.screenOf(a.code)).toBe('see_desk');
  });

  it('revokes the old code when the swap keeps failing, and counts it done', async () => {
    reset();
    const t = await setup();
    const a = await t.guest();
    const b = await t.guest();
    expect(await t.screenOf(a.code)).toBe('choose');
    t.kit.clock.advance(1000);
    state.published = [];
    const started = await t.start();
    state.takenRef =
      (
        await first<{ quad_ref: string }>(
          t.kit.env.DB,
          "SELECT quad_ref FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest'",
          [b.pass.id],
        )
      )?.quad_ref ?? '';
    state.poison = 2;
    state.poisonPass = a.pass.id;
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.row(started.id)).toMatchObject({ done: 2, failed: 0 });
    expect(await t.live(a.pass.id)).toEqual([]);
    expect(await t.screenOf(a.code)).toBe('see_desk');
    expect(await t.live(b.pass.id)).toEqual([{ gen: 2 }]);
  });

  it('still rotates when a write to the pass bumps its version after the page was read', async () => {
    reset();
    const t = await setup();
    const a = await t.guest();
    t.kit.clock.advance(1000);
    await t.start();
    await run(t.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [a.pass.id]);
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.live(a.pass.id)).toEqual([{ gen: 2 }]);
    expect(await t.screenOf(a.code)).toBe('see_desk');
  });

  it('leaves deleted and voided passes alone', async () => {
    reset();
    const t = await setup();
    const deleted = await t.guest();
    const voided = await t.guest();
    const active = await t.guest();
    await run(t.kit.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [
      t.kit.clock.now(),
      deleted.pass.id,
    ]);
    await run(t.kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [voided.pass.id]);
    t.kit.clock.advance(1000);
    state.published = [];
    const started = await t.start();
    expect(started.total).toBe(1);
    t.kit.clock.advance(1000);
    await t.drain();
    expect(await t.live(deleted.pass.id)).toEqual([{ gen: 1 }]);
    expect(await t.live(voided.pass.id)).toEqual([{ gen: 1 }]);
    expect(await t.live(active.pass.id)).toEqual([{ gen: 2 }]);
    expect(state.published).toEqual([active.pass.id]);
  });
});
