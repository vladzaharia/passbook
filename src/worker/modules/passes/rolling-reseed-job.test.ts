import { describe, expect, it, vi } from 'vitest';
import {
  fixtures,
  makeEnv,
  makeOrg,
  makePass,
  makeTemplate,
} from '../../../../test/helpers/index.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createLogger } from '../../platform/log.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { readRollingSealed } from './repo-rolling.ts';
import { reseedRolling } from './repo-rolling-reseed.ts';
import { prepareRollingSeed, rollingKeyMaterial } from './rolling-keys.ts';
import { rollingRotationPlan } from './rolling-plan.ts';
import { handleRollingReseed, startRollingReseed } from './rolling-reseed-job.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));
const ctxOf = (env: AppEnv, f: ReturnType<typeof fixtures>) =>
  createJobContext(env, 'test', { clock: f.clock, log: createLogger({}, { sink: () => {} }) });

async function setup() {
  const base = await makeEnv({ KEK_V1: kek(1) });
  const f = fixtures(base);
  const org = await makeOrg(f);
  const { resolved: template, registry } = makeTemplate();
  const pass = await makePass(f, { orgId: org.id, template, registry });
  const ring1 = await loadKekRing(base);
  const plan = await prepareRollingSeed(ctxOf(base, f), ring1, org.id, pass.id);
  await run(
    base.DB,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT id, org_id, mode, ?, ?, ?, ?, ?, ?, 600, 1 FROM passes WHERE id = ?`,
    [
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      pass.id,
    ],
  );
  await run(base.DB, "INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, 'S', 5)", [
    pass.id,
  ]);
  const v2 = { ...base, KEK_V2: kek(2) } as AppEnv;
  return { base, v2, f, org, pass, plan };
}

describe('passes.rolling_reseed', () => {
  it('new seeds use the ring current version and old rows keep opening under theirs', async () => {
    const kit = await setup();
    expect(kit.plan.keyVersion).toBe(1);
    const ring2 = await loadKekRing(kit.v2);
    const fresh = await prepareRollingSeed(ctxOf(kit.v2, kit.f), ring2, kit.org.id, 'p-new');
    expect(fresh.keyVersion).toBe(2);
    const sealed = await readRollingSealed(kit.base.DB, kit.org.id, 'live', kit.pass.id);
    await expect(rollingKeyMaterial(kit.v2, ring2, sealed as never, 'S')).resolves.toMatchObject({
      key: expect.any(Uint8Array),
    });
  });

  it('moves a row to a fresh seed on the new master and clears its marks', async () => {
    const kit = await setup();
    await handleRollingReseed(
      { kind: 'passes.rolling_reseed', fromVersion: 1, after: '' },
      ctxOf(kit.v2, kit.f),
    );
    const row = await first<{ key_version: number; handle_ref: string }>(
      kit.base.DB,
      'SELECT key_version, handle_ref FROM pass_rolling WHERE pass_id = ?',
      [kit.pass.id],
    );
    expect(row?.key_version).toBe(2);
    expect(row?.handle_ref).not.toBe(kit.plan.handleRef);
    expect(
      await all(kit.base.DB, 'SELECT 1 FROM pass_rolling_marks WHERE pass_id = ?', [kit.pass.id]),
    ).toHaveLength(0);
  });

  it('leaves another org alone when scoped to an org, and does nothing at the current version', async () => {
    const kit = await setup();
    const other = {
      kind: 'passes.rolling_reseed',
      fromVersion: 1,
      orgId: 'org-other',
      after: '',
    } as const;
    await handleRollingReseed(other, ctxOf(kit.v2, kit.f));
    await handleRollingReseed(
      { kind: 'passes.rolling_reseed', fromVersion: 1, after: '' },
      ctxOf(kit.base, kit.f),
    );
    const row = await first<{ key_version: number }>(
      kit.base.DB,
      'SELECT key_version FROM pass_rolling WHERE pass_id = ?',
      [kit.pass.id],
    );
    expect(row?.key_version).toBe(1);
  });

  it('starts only when ROLLING_RESEED names an older version that still has rows', async () => {
    const kit = await setup();
    const send = vi.spyOn(kit.base.JOBS, 'send').mockResolvedValue(undefined as never);
    await startRollingReseed(ctxOf(kit.v2, kit.f));
    expect(send).not.toHaveBeenCalled();
    await startRollingReseed(ctxOf({ ...kit.v2, ROLLING_RESEED: '2' } as AppEnv, kit.f));
    expect(send).not.toHaveBeenCalled();
    await startRollingReseed(ctxOf({ ...kit.v2, ROLLING_RESEED: '1' } as AppEnv, kit.f));
    expect(send).toHaveBeenCalledWith({
      kind: 'passes.rolling_reseed',
      fromVersion: 1,
      after: '',
    });
    send.mockRestore();
  });

  it('two cron ticks queue one chain while a page keeps the lease, and a dead chain is replaced', async () => {
    const kit = await setup();
    await run(kit.base.DB, "DELETE FROM settings WHERE scope = 'system'");
    const send = vi.spyOn(kit.base.JOBS, 'send').mockResolvedValue(undefined as never);
    const tick = () =>
      startRollingReseed(ctxOf({ ...kit.v2, ROLLING_RESEED: '1' } as AppEnv, kit.f));
    await tick();
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
    kit.f.clock.advance(11 * 60_000);
    await tick();
    expect(send).toHaveBeenCalledTimes(2);
    send.mockRestore();
  });

  it('only moves a row of its own org and mode', async () => {
    const kit = await setup();
    const plan = await prepareRollingSeed(
      ctxOf(kit.v2, kit.f),
      await loadKekRing(kit.v2),
      kit.org.id,
      kit.pass.id,
    );
    const cas = { oldHandleRef: kit.plan.handleRef, oldVersion: 1, now: 1 };
    expect(
      await reseedRolling(kit.base.DB, plan, { ...cas, orgId: 'org-other', mode: 'live' }),
    ).toBe(false);
    expect(
      await reseedRolling(kit.base.DB, plan, { ...cas, orgId: kit.org.id, mode: 'test' }),
    ).toBe(false);
    expect(
      await reseedRolling(kit.base.DB, plan, { ...cas, orgId: kit.org.id, mode: 'live' }),
    ).toBe(true);
  });

  it('logs a done line with counts and no ids when the chain ends', async () => {
    const kit = await setup();
    const lines: string[] = [];
    const ctx = createJobContext(kit.v2, 'test', {
      clock: kit.f.clock,
      log: createLogger({}, { sink: (line: unknown) => lines.push(String(line)) }),
    });
    await handleRollingReseed({ kind: 'passes.rolling_reseed', fromVersion: 1, after: '' }, ctx);
    const done = lines.find((l) => l.includes('passes.rolling_reseed_done')) ?? '';
    expect(done).toContain('"left":0');
    expect(done).not.toContain(kit.pass.id);
  });
});

describe('rolling rotation plan and tenant scope', () => {
  it('gives no plan, and loads no KEK, for a pass that does not roll', async () => {
    const kit = await setup();
    const { resolved: template, registry } = makeTemplate();
    const plain = await makePass(kit.f, { orgId: kit.org.id, template, registry });
    const noKek = ctxOf({ ...kit.base, KEK_V1: undefined } as unknown as AppEnv, kit.f);
    await expect(rollingRotationPlan(noKek, kit.org.id, plain.id)).resolves.toBeUndefined();
    await expect(
      rollingRotationPlan(ctxOf(kit.base, kit.f), kit.org.id, kit.pass.id),
    ).resolves.toMatchObject({ passId: kit.pass.id });
  });

  it('reads a sealed seed only for its own org and mode', async () => {
    const kit = await setup();
    expect(await readRollingSealed(kit.base.DB, kit.org.id, 'live', kit.pass.id)).not.toBeNull();
    expect(await readRollingSealed(kit.base.DB, 'org-other', 'live', kit.pass.id)).toBeNull();
    expect(await readRollingSealed(kit.base.DB, kit.org.id, 'test', kit.pass.id)).toBeNull();
  });
});
