import { PASS_STYLES } from '../../../passkit/types.ts';
import { LIVE_CODE_COPY } from '../../../shared/copy/live-code.ts';
import {
  formatRollingCode,
  periodFor,
  stepFor,
  stepStartMs,
  totp,
} from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readRollingForEmit } from './repo-rolling-emit.ts';
import { rollingKeyMaterial } from './rolling-keys.ts';

export type RollingChannel = 'A' | 'W' | 'S';

/** A minted code for one channel at the clock's step. Never stored, logged or audited. */
export interface RollingMint {
  value: string;
  step: number;
  /** Start of the step in ms. */
  stepStartMs: number;
  periodS: number;
  /** The static scan code the rolling code replaces (the pass's `scan_code`). */
  scanCode: string;
}

/** The code for `channel` at the step of the clock, or null when the pass does not roll. */
export async function mintRolling(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
  channel: RollingChannel,
): Promise<RollingMint | null> {
  const row = await readRollingForEmit(ctx.env.DB, pass.orgId, pass.id);
  if (!row) return null;
  if (!row.scanCode)
    throw new AppError('ROLLING_CODE_MISSING', 500, 'The pass cannot show its rolling code.');
  const periodS = periodFor(channel, row.intervalS);
  const step = stepFor(ctx.clock.now(), periodS);
  const { handle, key } = await rollingKeyMaterial(
    ctx.env,
    await loadKekRing(ctx.env),
    row,
    channel,
  );
  return {
    value: formatRollingCode(channel, handle, await totp(key, step)),
    step,
    stepStartMs: stepStartMs(step, periodS),
    periodS,
    scanCode: row.scanCode,
  };
}

/**
 * The per-pass Google (`G`) TOTP key: the only key that may leave the server (the phone computes the code from
 * it). Null when the pass does not roll. No code is minted and nothing is logged; callers must not log it.
 */
export async function googleRollingKey(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<{ handle: string; keyHex: string; intervalS: number } | null> {
  const row = await readRollingForEmit(ctx.env.DB, pass.orgId, pass.id);
  if (!row) return null;
  const { handle, key } = await rollingKeyMaterial(ctx.env, await loadKekRing(ctx.env), row, 'G');
  const keyHex = Array.from(key, (b) => b.toString(16).padStart(2, '0')).join('');
  return { handle, keyHex, intervalS: periodFor('G', row.intervalS) };
}

/** The Apple code for the step at fetch (badge-login D11). */
export interface RollingEmit {
  code: string;
  step: number;
  /** Start of the step in ms: the file's Last-Modified moves with it. */
  startedAt: number;
  scanCode: string;
}

/** Null when the pass does not roll. A rolling pass's Apple code is `A` for the step at `now`. */
export async function rollingEmit(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<RollingEmit | null> {
  const m = await mintRolling(ctx, pass, 'A');
  return m && { code: m.value, step: m.step, startedAt: m.stepStartMs, scanCode: m.scanCode };
}

interface BarcodeJson {
  message?: unknown;
}

function barcodesOf(json: Record<string, unknown>): BarcodeJson[] {
  const list = Array.isArray(json.barcodes) ? (json.barcodes as BarcodeJson[]) : [];
  const single =
    json.barcode && typeof json.barcode === 'object' ? [json.barcode as BarcodeJson] : [];
  return [...list, ...single];
}

/**
 * Where the static scan code sits in a pass.json: indexes into `barcodes[]`, with -1 for the legacy single
 * `barcode`. The exact match `withRollingCode` swaps: the message equals the scan code.
 */
export function scanCodeBarcodeIndexes(json: Record<string, unknown>, scanCode: string): number[] {
  const out: number[] = [];
  const list = Array.isArray(json.barcodes) ? (json.barcodes as BarcodeJson[]) : [];
  list.forEach((b, i) => {
    if (b && typeof b === 'object' && b.message === scanCode) out.push(i);
  });
  const single = json.barcode as BarcodeJson | undefined;
  if (single && typeof single === 'object' && single.message === scanCode) out.push(-1);
  return out;
}

/** The reserved field keys of the LiveCode explainer (back, and the info group); a template field of either is replaced. */
export const LIVE_CODE_FIELD_KEY = 'live-code';
export const LIVE_CODE_INFO_KEY = 'live-code-info';

const GLYPH_PREFIX = /^\s*↻?\s*Live\s?Code\s*[·•:-]\s*/i;

/** altText is the human number only: any "LiveCode" lead-in a template wrote is stripped. */
const humanNumber = (alt: unknown): string | undefined =>
  typeof alt === 'string' ? LIVE_CODE_COPY.altText(alt.replace(GLYPH_PREFIX, '')) : undefined;

/** The LiveCode field, first in `backFields` and (where the style has the group) `additionalInfoFields`. */
function withLiveCodeFields(json: Record<string, unknown>): void {
  const field = (key: string) => ({
    key,
    label: LIVE_CODE_COPY.name,
    value: LIVE_CODE_COPY.detail,
  });
  for (const style of PASS_STYLES) {
    const dict = json[style];
    if (!dict || typeof dict !== 'object') continue;
    const d = dict as Record<string, unknown>;
    const groups: [string, string][] = [['backFields', LIVE_CODE_FIELD_KEY]];
    if (style === 'eventTicket' || style === 'posterGeneric')
      groups.push(['additionalInfoFields', LIVE_CODE_INFO_KEY]);
    for (const [group, key] of groups) {
      const rest = (Array.isArray(d[group]) ? (d[group] as { key?: unknown }[]) : []).filter(
        (f) => f?.key !== LIVE_CODE_FIELD_KEY && f?.key !== LIVE_CODE_INFO_KEY,
      );
      d[group] = [field(key), ...rest];
    }
  }
}

/**
 * Puts the rolling code where the static scan code was. A rolling pass never leaves with the static code:
 * a pass.json that has no such barcode is refused rather than served.
 */
export function withRollingCode(json: Record<string, unknown>, emit: RollingEmit): void {
  const at = scanCodeBarcodeIndexes(json, emit.scanCode);
  if (at.length === 0) {
    // A removed pass carries no barcode; nothing static is left to replace.
    if (json.voided === true && !JSON.stringify(json).includes(emit.scanCode)) return;
    throw new AppError('ROLLING_CODE_MISSING', 500, 'The pass cannot show its rolling code.');
  }
  const all = barcodesOf(json);
  for (const b of all) {
    if (b.message === emit.scanCode) b.message = emit.code;
    const alt = humanNumber((b as { altText?: unknown }).altText);
    if (alt !== undefined) (b as { altText?: unknown }).altText = alt;
  }
  withLiveCodeFields(json);
  // Fails closed: the static code bound anywhere else (a field, nfc.message, a URL) must not leave either.
  if (JSON.stringify(json).includes(emit.scanCode))
    throw new AppError('ROLLING_CODE_MISSING', 500, 'The pass cannot show its rolling code.');
}
