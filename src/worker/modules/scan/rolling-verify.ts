import {
  handleRef,
  markAllows,
  type RollingChannel,
  type RollingRead,
  verifyRollingValue,
} from '../../../shared/rolling-code.ts';
import { type KekRing, loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rollingKeyMaterial, rollingMaster } from '../passes/rolling-keys.ts';
import { type RollingRow, readRollingRow } from './repo-rolling-marks.ts';

/** `access` accepts any channel and needs no new step; `credential` (sign-in, step-up, override) never takes `W` and needs a step above the mark. */
export type RollingPurpose = 'access' | 'credential';

export type RollingRefusal = 'not_found' | 'expired' | 'used' | 'portal';

export type RollingVerdict =
  | { ok: true; passId: string; handleRef: string; channel: RollingChannel; step: number }
  | { ok: false; reason: Exclude<RollingRefusal, 'used'> }
  /** A step already spent: the pass is named so a caller can check what it may say about it. */
  | { ok: false; reason: 'used'; passId: string };

export type RollingParsed = Extract<RollingRead, { kind: 'rolling' }>;

/** The handle's `handle_ref` under every master version the ring holds: a row keeps the version it was sealed under. */
export async function rollingRefs(env: object, ring: KekRing, handle: string): Promise<string[]> {
  const refs: string[] = [];
  for (const version of ring.keys.keys())
    refs.push(await handleRef(await rollingMaster(env, version), handle));
  return refs;
}

/**
 * Checks a read against the row found for it: opens the seed under the row's own `key_version`, then checks
 * the value against the channel's windows. The seed is never used directly. `W` is refused as a credential (D4, BL11 F4).
 */
export async function verifyAgainstRow(
  env: object,
  ring: KekRing,
  row: RollingRow,
  read: RollingParsed,
  purpose: RollingPurpose,
  nowMs: number,
): Promise<RollingVerdict> {
  if (purpose === 'credential' && read.channel === 'W') return { ok: false, reason: 'portal' };
  const { handle, key } = await rollingKeyMaterial(env, ring, row, read.channel);
  if (handle !== read.handle) return { ok: false, reason: 'not_found' };
  const step = await verifyRollingValue(key, read.channel, row.intervalS, nowMs, read.value);
  if (step === null) return { ok: false, reason: 'expired' };
  if (!markAllows(purpose, step, row.mark))
    return { ok: false, reason: 'used', passId: row.passId };
  return { ok: true, passId: row.passId, handleRef: row.handleRef, channel: read.channel, step };
}

/** A rolling read by handle in the device's org and mode: lookup by `handle_ref`, then `verifyAgainstRow`. */
export async function verifyRollingRead(
  ctx: ServiceContext,
  scope: { orgId: string; mode: string },
  read: RollingParsed,
  purpose: RollingPurpose,
  nowMs: number,
): Promise<RollingVerdict> {
  if (purpose === 'credential' && read.channel === 'W') return { ok: false, reason: 'portal' };
  const ring = await loadKekRing(ctx.env);
  const refs = await rollingRefs(ctx.env, ring, read.handle);
  const row = await readRollingRow(ctx.env.DB, scope.orgId, scope.mode, refs, read.channel);
  if (!row) return { ok: false, reason: 'not_found' };
  return verifyAgainstRow(ctx.env, ring, row, read, purpose, nowMs);
}
