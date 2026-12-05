import { googleRotatingBarcode, periodFor } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hasRolling, readRollingSealed } from '../passes/repo-rolling.ts';
import { rollingKeyMaterial } from '../passes/rolling-keys.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import { getRollingEmitted, rollingFingerprint, setRollingEmitted } from './repo-rolling-google.ts';

export const ROLLING_WALLET_UNAVAILABLE = 'ROLLING_WALLET_UNAVAILABLE' as const;

// Moves to passes/rolling-emit.ts when BL14 lands: `googleRollingKey` keeps this name and signature.
// Only the per-pass Google (`G`) key may leave the server (bl11 F4). Nothing here logs key material.

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

interface RollingPassRef {
  id: string;
  orgId: string;
  mode: string;
}

async function googleMaterial(ctx: ServiceContext, pass: RollingPassRef) {
  const row = await readRollingSealed(ctx.env.DB, pass.orgId, pass.mode, pass.id);
  if (!row) return null;
  const { handle, key } = await rollingKeyMaterial(ctx.env, await loadKekRing(ctx.env), row, 'G');
  return { handle, key, intervalS: periodFor('G', row.intervalS) };
}

/** The handle and G key for the phone's own TOTP, or null when the pass does not roll. Not a mint. */
export async function googleRollingKey(
  ctx: ServiceContext,
  pass: RollingPassRef,
): Promise<{ handle: string; keyHex: string; intervalS: number } | null> {
  const m = await googleMaterial(ctx, pass);
  return m ? { handle: m.handle, keyHex: hex(m.key), intervalS: m.intervalS } : null;
}

/** Rolling replaces the static barcode: no `barcode`, a `rotatingBarcode` whose code the phone computes. */
export function applyGoogleRolling(
  projection: GoogleGenericProjection,
  rotating: ReturnType<typeof googleRotatingBarcode>,
): GoogleGenericProjection {
  const { barcode: _static, ...rest } = projection;
  return {
    ...rest,
    rotatingBarcode: { ...rotating, renderEncoding: 'UTF_8', alternateText: '' },
  } as GoogleGenericProjection;
}

export interface GoogleRollingWrite {
  projection: GoogleGenericProjection;
  /** A PUT that replaces the code fields: set when this write rolls, or when the last one did. */
  replaceCodes: boolean;
  rolling: boolean;
}

export async function googleRollingWrite(
  ctx: ServiceContext,
  op: { orgId: string; mode: string; passId: string; instanceId: string },
  projection: GoogleGenericProjection,
): Promise<GoogleRollingWrite> {
  const m = await googleMaterial(ctx, { id: op.passId, orgId: op.orgId, mode: op.mode });
  if (!m) {
    const was = await getRollingEmitted(ctx.env.DB, op);
    return { projection, replaceCodes: was, rolling: false };
  }
  ctx.log.info('wallet.google_rolling_emit', {
    orgId: op.orgId,
    code: 'WALLET_GOOGLE_ROLLING_EMIT',
    channel: 'G',
    intervalS: m.intervalS,
  });
  const rotating = googleRotatingBarcode(m.handle, m.key, m.intervalS);
  return {
    projection: applyGoogleRolling(projection, rotating),
    replaceCodes: true,
    rolling: true,
  };
}

/** What the last Google write carried, so turning rolling off still sends a PUT that clears the code. */
export async function markGoogleRollingEmitted(
  ctx: ServiceContext,
  op: { orgId: string; instanceId: string },
  rolling: boolean,
): Promise<void> {
  await setRollingEmitted(ctx.env.DB, { orgId: op.orgId, instanceId: op.instanceId, on: rolling });
}

/**
 * Names the seed and interval a Google object was written under, never the handle or a key.
 * `r:off` when the pass stopped rolling after a rolling write, so the request key moves and the clearing PUT is queued.
 */
export async function googleRollingFingerprint(
  db: D1Database,
  p: { orgId: string; passId: string; instanceId: string },
): Promise<string | null> {
  const f = await rollingFingerprint(db, p);
  if (f) return f;
  return (await getRollingEmitted(db, p)) ? 'r:off' : null;
}

/** True, with a logged refusal, when the pass rolls: Samsung has no code for it. */
export async function samsungRollingRefused(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<boolean> {
  if (!(await hasRolling(ctx.env.DB, pass.orgId, pass.id))) return false;
  ctx.log.info('wallet.samsung_rolling_refused', {
    orgId: pass.orgId,
    code: ROLLING_WALLET_UNAVAILABLE,
  });
  return true;
}
