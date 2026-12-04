import { googleRotatingBarcode, periodFor } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hasRolling, readRollingSealed } from '../passes/repo-rolling.ts';
import { rollingKeyMaterial } from '../passes/rolling-keys.ts';
import type { GoogleGenericProjection } from './google-projection.ts';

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
  const was = await first<{ n: number }>(
    ctx.env.DB,
    'SELECT 1 AS n FROM wallet_provider_instances WHERE id = ? AND rolling_emitted = 1',
    [op.instanceId],
  );
  if (!m) return { projection, replaceCodes: was !== null, rolling: false };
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
  instanceId: string,
  rolling: boolean,
): Promise<void> {
  await run(ctx.env.DB, 'UPDATE wallet_provider_instances SET rolling_emitted = ? WHERE id = ?', [
    rolling ? 1 : 0,
    instanceId,
  ]);
}

/** Names the seed and interval a Google object was written under, never the handle or a key. */
export async function googleRollingFingerprint(
  db: D1Database,
  passId: string,
  orgId: string,
): Promise<string | null> {
  const r = await first<{ interval_s: number; at: number }>(
    db,
    'SELECT interval_s, COALESCE(rotated_at, created_at) AS at FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [passId, orgId],
  );
  return r ? `r:${r.interval_s}:${r.at}` : null;
}

export const rollingWalletUnavailable = () =>
  new ConflictError(
    'This pass rolls its code and cannot be saved to this wallet.',
    'ROLLING_WALLET_UNAVAILABLE',
  );

/** True, with a logged refusal, when the pass rolls: Samsung has no code for it. */
export async function samsungRollingRefused(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<boolean> {
  if (!(await hasRolling(ctx.env.DB, pass.orgId, pass.id))) return false;
  ctx.log.info('wallet.samsung_rolling_refused', {
    orgId: pass.orgId,
    code: rollingWalletUnavailable().code,
  });
  return true;
}
