import { beforeAll, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { advanceApple, type DueRolling } from './repo-rolling-refresh.ts';
import { refreshRollingApple } from './rolling-refresh.ts';
import { startRolling } from './rolling-test-fixtures.ts';

const preview = vi.hoisted(() => ({ onCheck: null as null | (() => Promise<void>) }));
vi.mock('../developer/fence.ts', async (orig) => ({
  ...(await orig<typeof import('../developer/fence.ts')>()),
  isPreviewOnlyOrg: async () => {
    await preview.onCheck?.();
    return preview.onCheck !== null;
  },
}));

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

async function setOrgStatus(orgId: string, status: 'active' | 'suspended') {
  await run(kit.env.DB, 'UPDATE orgs SET status = ? WHERE id = ?', [status, orgId]);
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
    await refreshRollingApple(jobCtxOf(kit));
    const mine = kit.apns.sent.filter((s) => s.target.collapseId === pass.id);
    expect(mine.map((s) => s.token).sort()).toEqual([tok('1'), tok('2')]);
    const now = kit.ctx.clock.now();
    const step = Math.floor(now / STEP);
    expect(await state(pass.id)).toEqual({ next_push_at: (step + 1) * STEP, last_step: step });
    kit.apns.sent.length = 0;
    await refreshRollingApple(jobCtxOf(kit));
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toEqual([]);
    kit.clock.advance(STEP);
    await refreshRollingApple(jobCtxOf(kit));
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
      await refreshRollingApple(jobCtxOf(kit));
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
    await refreshRollingApple(jobCtxOf(kit));
    expect(await count()).toBe(before);
  });

  it('stops pushing a device after five failures until its next fetch', async () => {
    const pass = await rollingPass(tok('4'));
    kit.apns.results.set(tok('4'), { status: 503 });
    for (let i = 0; i < 6; i += 1) {
      kit.clock.advance(STEP);
      kit.apns.sent.length = 0;
      await refreshRollingApple(jobCtxOf(kit));
      expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(
        i < 5 ? 1 : 0,
      );
    }
    await run(kit.env.DB, 'UPDATE registrations SET push_failures = 0 WHERE pass_id = ?', [
      pass.id,
    ]);
    kit.clock.advance(STEP);
    kit.apns.sent.length = 0;
    await refreshRollingApple(jobCtxOf(kit));
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(1);
    kit.apns.results.delete(tok('4'));
  });

  it('drops a registration APNs reports gone', async () => {
    const pass = await rollingPass(tok('5'));
    kit.apns.results.set(tok('5'), { status: 410, reason: 'Unregistered' });
    await refreshRollingApple(jobCtxOf(kit));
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
    await refreshRollingApple(jobCtxOf(kit));
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toEqual([]);
  });

  it('pauses while the org is suspended and resumes on reactivation', async () => {
    const pass = await rollingPass(tok('7'));
    const before = await state(pass.id);
    await setOrgStatus(pass.orgId, 'suspended');
    try {
      kit.apns.sent.length = 0;
      await refreshRollingApple(jobCtxOf(kit));
      expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toEqual([]);
      expect(await state(pass.id)).toEqual(before);
    } finally {
      await setOrgStatus(pass.orgId, 'active');
    }
    await refreshRollingApple(jobCtxOf(kit));
    expect(kit.apns.sent.filter((s) => s.target.collapseId === pass.id)).toHaveLength(1);
    expect((await state(pass.id))?.next_push_at).toBeGreaterThan(kit.ctx.clock.now());
  });

  it('leaves the schedule alone when the org is suspended during the push', async () => {
    const pass = await rollingPass(tok('8'));
    const before = await state(pass.id);
    const send = kit.apns.send;
    kit.apns.send = async (target, tokens, now) => {
      await setOrgStatus(pass.orgId, 'suspended');
      return send(target, tokens, now);
    };
    const ctx = jobCtxOf(kit);
    const errors = vi.spyOn(ctx.log, 'error');
    try {
      await refreshRollingApple(ctx);
    } finally {
      kit.apns.send = send;
      await setOrgStatus(pass.orgId, 'active');
    }
    expect(errors).not.toHaveBeenCalled();
    expect(await state(pass.id)).toEqual(before);
  });

  it('counts a preview-only pass whose org stops being active as paused', async () => {
    const pass = await rollingPass(tok('9'));
    const before = await state(pass.id);
    preview.onCheck = () => setOrgStatus(pass.orgId, 'suspended');
    const ctx = jobCtxOf(kit);
    const info = vi.spyOn(ctx.log, 'info');
    try {
      await refreshRollingApple(ctx);
    } finally {
      preview.onCheck = null;
      await setOrgStatus(pass.orgId, 'active');
    }
    expect(await state(pass.id)).toEqual(before);
    const line = info.mock.calls.find((c) => c[0] === 'passes.rolling_refresh')?.[1] as
      | { due: number; paused: number; errors: number }
      | undefined;
    expect(line?.paused).toBeGreaterThan(0);
    expect(line).toMatchObject({ errors: 0, paused: line?.due });
  });

  it('skips a pass whose mode is invalid and logs a stable code', async () => {
    const pass = await rollingPass(tok('a'));
    const before = await state(pass.id);
    const ctx = jobCtxOf(kit);
    const errors = vi.spyOn(ctx.log, 'error');
    const due: DueRolling = {
      passId: pass.id,
      orgId: pass.orgId,
      identityId: pass.identityId,
      mode: 'bogus',
      templateId: pass.templateId,
      credentialGeneration: 1,
      nextPushAt: before?.next_push_at ?? 0,
    };
    expect(await advanceApple(ctx, due, 5, 99)).toBe(false);
    expect(errors).toHaveBeenCalledWith(
      'passes.rolling_refresh_mode',
      expect.objectContaining({ code: 'ROLLING_REFRESH_MODE_INVALID', passId: pass.id }),
    );
    expect(await state(pass.id)).toEqual(before);
  });
});
