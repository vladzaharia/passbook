import { describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { idpCheck } from '../../../shared/operations/kinds/idp.ts';
import { idpOffboard } from '../../../shared/operations/kinds/idp-offboard.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { idpClient } from './client.ts';
import { openGate } from './jobs.ts';
import { admin, installOpsRig, opOf, read, rig, runNext, start } from './ops-test-fixtures.ts';

installOpsRig();

/** Health as the binding reports it before Set up: configuration reasons, and the part Set up cannot fix. */
function reportUnsafe(unsafe: string[], setupBlock: string[] = []) {
  const health = rig.idp.health.bind(rig.idp);
  rig.idp.health = async () => ({ ...(await health()), unsafe, setupBlock });
}

const gateOf = () => {
  const ctx = createJobContext(rig.h.env, 'test', { clock: rig.h.clock });
  return openGate(ctx, idpClient(rig.h.env, ctx.log), 'idp.test');
};

describe('openGate', () => {
  it('opens, and says why it did not', async () => {
    expect(await gateOf()).toMatchObject({ ok: true, dry: false });
    rig.idp.frozen = true;
    expect(await gateOf()).toEqual({ ok: false, why: 'frozen' });
    rig.idp.frozen = false;
    reportUnsafe(['role_unplaced:platform_admin']);
    expect(await gateOf()).toEqual({ ok: false, why: 'unsafe', setupBlock: [], frozen: false });
    reportUnsafe(['group_not_found:console'], ['group_not_found:console']);
    expect(await gateOf()).toEqual({
      ok: false,
      why: 'unsafe',
      setupBlock: ['group_not_found:console'],
      frozen: false,
    });
    reportUnsafe([]);
    rig.idp.failNext('IDP_UPSTREAM', 'health');
    expect(await gateOf()).toEqual({ ok: false, why: 'unavailable' });
  });
});

it('logs IDP_FROZEN when frozen and unsafe at once', async () => {
  rig.idp.frozen = true;
  reportUnsafe(['role_unplaced:platform_admin']);
  const logs: unknown[] = [];
  const ctx = createJobContext(rig.h.env, 'test', { clock: rig.h.clock });
  const warn = vi.spyOn(ctx.log, 'warn').mockImplementation((...a: unknown[]) => void logs.push(a));
  expect(await openGate(ctx, idpClient(rig.h.env, ctx.log), 'idp.test')).toEqual({
    ok: false,
    why: 'unsafe',
    setupBlock: [],
    frozen: true,
  });
  expect(logs).toContainEqual([
    'idp.test.not_ready',
    expect.objectContaining({ code: 'IDP_FROZEN' }),
  ]);
  warn.mockRestore();
});

describe('a check that cannot start', () => {
  const failure = async (prepare: () => void) => {
    const a = await admin();
    prepare();
    const op = await opOf(await start('/api/v1/platform/idp/reconcile', 'POST', a.headers));
    await runNext(op);
    return (await read(op.id, a.headers)).error;
  };
  const text = (code: string) => idpCheck.errors?.[code];

  it('says the changes are paused', async () => {
    const error = await failure(() => {
      rig.idp.frozen = true;
    });
    expect(error).toMatchObject({ code: 'IDP_FROZEN', step: 'connect' });
    expect(text('IDP_FROZEN')).toBe('Polaris ID changes are paused. Ask the PassBook owner.');
  });

  it('says the changes are paused when frozen and unsafe at once', async () => {
    const error = await failure(() => {
      rig.idp.frozen = true;
      reportUnsafe(['role_unplaced:platform_admin']);
    });
    expect(error).toMatchObject({ code: 'IDP_FROZEN', step: 'connect' });
  });

  it('says Set up is not finished', async () => {
    const error = await failure(() => {
      reportUnsafe(['role_unplaced:platform_admin']);
    });
    expect(error).toMatchObject({ code: 'IDP_SETUP_REQUIRED', step: 'connect' });
    expect(text('IDP_SETUP_REQUIRED')).toBe('Polaris ID needs Set up. Run Set up, then retry.');
  });

  it('points at the blocked item when Set up cannot fix it', async () => {
    const error = await failure(() => {
      reportUnsafe(['group_name_mismatch:console'], ['group_name_mismatch:console']);
    });
    expect(error).toMatchObject({ code: 'IDP_SETUP_BLOCKED', step: 'connect' });
    expect(text('IDP_SETUP_BLOCKED')).toBe(
      'Set up is blocked. Fix the blocked item on the Set up tab.',
    );
  });

  it('says Polaris ID did not answer', async () => {
    const error = await failure(() => rig.idp.failNext('IDP_UPSTREAM', 'health'));
    expect(error).toMatchObject({ code: 'IDP_NOT_READY', step: 'connect' });
    expect(text('IDP_NOT_READY')).toBe('Polaris ID did not answer. Retry in a few minutes.');
  });
});

it('offboard says the same things as check', () => {
  for (const code of ['IDP_FROZEN', 'IDP_SETUP_REQUIRED', 'IDP_SETUP_BLOCKED', 'IDP_NOT_READY'])
    expect(idpOffboard.errors?.[code], code).toBe(idpCheck.errors?.[code]);
});

describe('the start limit', () => {
  const calls: string[] = [];
  const count = (name: string, ok: boolean) => ({
    limit: async ({ key }: { key: string }) => {
      calls.push(`${name}:${key}`);
      return { success: ok };
    },
  });

  it('uses its own limiter, not the refresh one', async () => {
    calls.length = 0;
    Object.assign(rig.h.env, {
      RL_IDP_OPS: count('ops', true),
      RL_REFRESH: count('refresh', false),
    });
    const a = await admin();
    const res = await start('/api/v1/platform/idp/reconcile', 'POST', a.headers);
    expect(res.status).toBe(202);
    expect(calls).toEqual([`ops:RL_IDP_OPS:${a.user.id}`]);
  });

  it('answers 429 with its own text, and a replay never reaches it', async () => {
    const a = await admin();
    const headers = { ...a.headers, 'idempotency-key': 'k-1' };
    const first = await start('/api/v1/platform/idp/reconcile', 'POST', headers);
    expect(first.status).toBe(202);
    calls.length = 0;
    Object.assign(rig.h.env, { RL_IDP_OPS: count('ops', false) });
    const again = await start('/api/v1/platform/idp/reconcile', 'POST', headers);
    expect(again.status).toBe(202);
    expect(calls).toEqual([]);
    const limited = await start('/api/v1/platform/idp/reconcile', 'POST', a.headers, {
      dryRun: true,
    });
    await expectProblem(limited, 429, 'RATE_LIMITED');
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(((await limited.json()) as { detail?: string }).detail).toBe(
      'Too many Polaris ID runs. Wait a minute, then retry.',
    );
  });
});
