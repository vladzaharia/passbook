import { googleRotatingBarcode, periodFor } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hasRolling, readRollingSealed } from '../passes/repo-rolling.ts';
import { rollingKeyMaterial } from '../passes/rolling-keys.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import { googleInstanceHeld } from './repo-google-badge-saves.ts';
import { getRollingEmitted, rollingFingerprint, setRollingEmitted } from './repo-rolling-google.ts';
import { heldGoogleOverlay, runHoldSteps } from './rolling-google-hold.ts';
import {
  googleAlternateText,
  withLiveCodeHero,
  withLiveCodeModule,
  withoutLiveCodeModule,
} from './rolling-google-live-code.ts';

export const ROLLING_WALLET_UNAVAILABLE = 'ROLLING_WALLET_UNAVAILABLE' as const;

// Only the per-pass Google (`G`) key may leave the server (bl11 F4). Nothing here logs key material.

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

/** Rolling replaces the static barcode: no `barcode`, a `rotatingBarcode` whose code the phone computes. */
export function applyGoogleRolling(
  projection: GoogleGenericProjection,
  rotating: ReturnType<typeof googleRotatingBarcode>,
): GoogleGenericProjection {
  const { barcode: _static, ...rest } = projection;
  return {
    ...rest,
    rotatingBarcode: {
      ...rotating,
      renderEncoding: 'UTF_8',
      alternateText: googleAlternateText(projection),
    },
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
  art: { candidateId?: string; classHero?: unknown } = {},
): Promise<GoogleRollingWrite> {
  // A held badge (second Google save) stays INACTIVE with no code, whatever the seed is now.
  if (await googleInstanceHeld(ctx.env.DB, op.instanceId)) {
    await runHoldSteps(ctx, op.instanceId);
    return {
      projection: withoutLiveCodeModule(heldGoogleOverlay(projection)),
      replaceCodes: true,
      rolling: false,
    };
  }
  const m = await googleMaterial(ctx, { id: op.passId, orgId: op.orgId, mode: op.mode });
  if (!m) {
    const was = await getRollingEmitted(ctx.env.DB, op);
    return { projection: withoutLiveCodeModule(projection), replaceCodes: was, rolling: false };
  }
  ctx.log.info('wallet.google_rolling_emit', {
    orgId: op.orgId,
    code: 'WALLET_GOOGLE_ROLLING_EMIT',
    channel: 'G',
    intervalS: m.intervalS,
  });
  const rotating = googleRotatingBarcode(m.handle, m.key, m.intervalS);
  const withModule = withLiveCodeModule(applyGoogleRolling(projection, rotating));
  // The compiler leads with LiveCode already; only a projection written without it can still lose a module here.
  if (withModule.dropped)
    ctx.log.info('wallet.google_rolling_module_dropped', {
      orgId: op.orgId,
      code: 'WALLET_GOOGLE_ROLLING_MODULE_DROPPED',
    });
  return {
    projection: await withLiveCodeHero(
      ctx,
      { orgId: op.orgId, ...(art.candidateId ? { candidateId: art.candidateId } : {}) },
      withModule.projection,
      art.classHero,
    ),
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
  const base =
    (await rollingFingerprint(db, p)) ?? ((await getRollingEmitted(db, p)) ? 'r:off' : null);
  // A held instance moves the request key, so the INACTIVE overlay is queued whether or not the seed moved.
  return (await googleInstanceHeld(db, p.instanceId)) ? `${base ?? 'r'}:held` : base;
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
