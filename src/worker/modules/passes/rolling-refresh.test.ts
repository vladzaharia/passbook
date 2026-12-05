import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { refreshRollingApple } from './rolling-refresh.ts';
import { startRolling } from './rolling-test-fixtures.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

const tok = (c: string) => c.repeat(64);
const STEP = 1_800_000;

async function state(passId: string) {
  return first<{ next_push_at: number; last_step: number }>(
    kit.env.DB,
    "SELECT next_push_at, last_step FROM pass_rolling_state WHERE pass_id = ? AND channel = 'A'",
    [passId],
  );
}

async function rollingPass(...tokens: string[]) {
  const pass = await kit.pass();
  for (const [i, t] of tokens.entries()) await kit.device(pass, `dev-${i}-${pass.id}`, t);
  await startRolling(kit, pass);
  return pass;
}

describe('passes.rolling_refresh', () => {
  it('pushes each device once per step and schedules the next step', async () => {
    const pass = await rollingPass(tok('1'), tok('2'));
    kit.apns.sent.length = 0;
    await refreshRollingApple(kit.ctx);
    const mine = kit.apns.sent.filter((s) => s.target.collapseId === pass.id);
    expect(mine.map((s) => s.token).sort()).toEqual([tok('1'), tok('2')]);
    const now = kit.ctx.clock.now();
    const step = Math.floor(now / STEP);
    expect(await state(pass.id)).toEqual({ next_push_at: (step + 1) * STEP, last_step: step });
    kit.apns.sent.length = 0;
    await refreshRollingApple(kit.ctx);
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toEqual([]);
    kit.clock.advance(STEP);
    await refreshRollingApple(kit.ctx);
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(2);
  });

  it('keeps a rotate that lands during the refresh due at once', async () => {
    const pass = await rollingPass(tok('9'));
    await run(
      kit.env.DB,
      "UPDATE pass_rolling_state SET next_push_at = ? WHERE pass_id = ? AND channel = 'A'",
      [kit.ctx.clock.now() - 1, pass.id],
    );
    const send = kit.apns.send;
    kit.apns.send = async (target, tokens, now) => {
      await run(
        kit.env.DB,
        "UPDATE pass_rolling_state SET next_push_at = 0 WHERE pass_id = ? AND channel = 'A'",
        [pass.id],
      );
      return send(target, tokens, now);
    };
    try {
      await refreshRollingApple(kit.ctx);
    } finally {
      kit.apns.send = send;
    }
    expect((await state(pass.id))?.next_push_at).toBe(0);
  });

  it('writes no history, event, outbox or version row for a step', async () => {
    const pass = await rollingPass(tok('3'));
    const count = async () =>
      (
        await first<{ n: number }>(
          kit.env.DB,
          `SELECT (SELECT COUNT(*) FROM pass_events WHERE pass_id = ?1)
                + (SELECT COUNT(*) FROM outbox WHERE pass_id = ?1)
                + (SELECT version FROM passes WHERE id = ?1) AS n`,
          [pass.id],
        )
      )?.n;
    const before = await count();
    await refreshRollingApple(kit.ctx);
    expect(await count()).toBe(before);
  });

  it('stops pushing a device after five failures until its next fetch', async () => {
    const pass = await rollingPass(tok('4'));
    kit.apns.results.set(tok('4'), { status: 503 });
    for (let i = 0; i < 6; i += 1) {
      kit.clock.advance(STEP);
      kit.apns.sent.length = 0;
      await refreshRollingApple(kit.ctx);
      expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(
        i < 5 ? 1 : 0,
      );
    }
    await run(kit.env.DB, 'UPDATE registrations SET push_failures = 0 WHERE pass_id = ?', [
      pass.id,
    ]);
    kit.clock.advance(STEP);
    kit.apns.sent.length = 0;
    await refreshRollingApple(kit.ctx);
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(1);
    kit.apns.results.delete(tok('4'));
  });

  it('drops a registration APNs reports gone', async () => {
    const pass = await rollingPass(tok('5'));
    kit.apns.results.set(tok('5'), { status: 410, reason: 'Unregistered' });
    await refreshRollingApple(kit.ctx);
    const left = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM registrations WHERE pass_id = ?',
      [pass.id],
    );
    expect(left?.n).toBe(0);
    kit.apns.results.delete(tok('5'));
  });

  it('skips a pass that is voided or whose org is off', async () => {
    const pass = await rollingPass(tok('6'));
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    kit.apns.sent.length = 0;
    await refreshRollingApple(kit.ctx);
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toEqual([]);
  });
});
