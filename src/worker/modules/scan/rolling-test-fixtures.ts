import {
  formatRollingCode,
  periodFor,
  type RollingChannel,
  stepFor,
  totp,
} from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import { prepareRollingSeed, rollingKeyMaterial, rollingQuadKeys } from '../passes/rolling-keys.ts';
import { liveQuad, quadLocator } from '../passes/rolling-quad.ts';
import type { ScanKit } from './test-kit.ts';

/** Seeds a rolling pass and mints its codes: `code(channel, atMs)` is what a wallet shows at that time. */
export async function seedRolling(kit: ScanKit, pass: Pass, intervalS = 600, seed?: string) {
  const db = kit.env.DB;
  const ring = await loadKekRing(kit.env);
  const ctx = seed ? { ...kit.ctx, ids: { ...kit.ctx.ids, token: () => seed } } : kit.ctx;
  const plan = await prepareRollingSeed(
    ctx as typeof kit.ctx,
    ring,
    pass.orgId,
    pass.id,
    pass.mode,
  );
  await run(
    db,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, quad_loc_ref, quad_loc_version, interval_s, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      pass.id,
      pass.orgId,
      pass.mode,
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      plan.quadLocRef,
      plan.quadLocVersion,
      intervalS,
    ],
  );
  const sealed = {
    passId: pass.id,
    orgId: pass.orgId,
    envelope: plan.envelope,
    keyVersion: plan.keyVersion,
  };
  const { handle } = await rollingKeyMaterial(kit.env, ring, sealed, 'G');
  const stepAt = (channel: RollingChannel, atMs: number) =>
    stepFor(atMs, periodFor(channel, intervalS));
  const codeAtStep = async (channel: RollingChannel, step: number) => {
    const { key } = await rollingKeyMaterial(kit.env, ring, sealed, channel);
    return formatRollingCode(channel, handle, await totp(key, step));
  };
  const code = (channel: RollingChannel, atMs = kit.clock.now()) =>
    codeAtStep(channel, stepAt(channel, atMs));
  const keyOf = async (channel: RollingChannel) =>
    (await rollingKeyMaterial(kit.env, ring, sealed, channel)).key;
  /** The 8 characters a holder would type for a typed step (Apple's period). */
  const quadAtStep = async (step: number) => {
    const { master, seed } = await rollingQuadKeys(kit.env, ring, sealed);
    return (await quadLocator(master, handle)) + (await liveQuad(master, seed, step));
  };
  const quadStepAt = (atMs: number) => stepAt('A', atMs);
  return {
    handle,
    handleRef: plan.handleRef,
    sealed,
    stepAt,
    codeAtStep,
    code,
    keyOf,
    quadAtStep,
    quadStepAt,
  };
}

export type RollingSeeded = Awaited<ReturnType<typeof seedRolling>>;
