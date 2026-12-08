import { describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { setupScanKit } from '../scan/test-kit.ts';
import { guestTextOfPass } from './guest-text.ts';
import { handleQuadReset } from './jobs.ts';
import { countResetGuests } from './reset-guest.ts';

async function setup() {
  const kit = await setupScanKit();
  const tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  const kiosk = (
    await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    })
  ).headers;
  const sent: { kind: string; after: string; resetId: string; orgId: string }[] = [];
  const ctx = jobCtxOf(kit);
  const queued = {
    ...ctx,
    env: {
      ...ctx.env,
      JOBS: {
        send: async (m: (typeof sent)[number]) => void sent.push(m),
        sendBatch: async () => undefined,
      },
    },
  } as unknown as typeof ctx;
  const screenOf = async (code: string) =>
    ((await (await kit.post(kiosk, '/kiosk/code', { code })).json()) as { screen: string }).screen;
  const live = (passId: string) =>
    all<{ gen: number }>(
      kit.env.DB,
      "SELECT gen FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
      [passId],
    );
  const start = async (mode: 'live' | 'test' = 'live', at?: number) => {
    const id = ctx.ids.id();
    const now = at ?? kit.clock.now();
    const total = await countResetGuests(kit.env.DB, kit.org.id, mode, now);
    await run(
      kit.env.DB,
      `INSERT INTO quad_resets (id, org_id, mode, started_at, total, done, failed, cursor, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, '', ?)`,
      [id, kit.org.id, mode, now, total, now],
    );
    sent.push({ kind: 'quad.reset', orgId: kit.org.id, resetId: id, after: '' });
    return { id, total };
  };
  const row = (id: string) =>
    first<{ total: number; done: number; failed: number; finished_at: number | null }>(
      kit.env.DB,
      'SELECT total, done, failed, finished_at FROM quad_resets WHERE id = ?',
      [id],
    );
  const drain = async () => {
    for (let i = 0; i < 20 && sent.length > 0; i += 1) {
      const job = sent.shift();
      if (job) await handleQuadReset(job as never, queued);
    }
  };
  const guest = async (mode: 'live' | 'test' = 'live') => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { mode });
    return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
  };
  return { kit, row, sent, queued, screenOf, live, start, drain, guest };
}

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
