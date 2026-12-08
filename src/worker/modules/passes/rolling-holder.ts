import type { PassJson } from '../../../passkit/types.ts';
import { periodFor, stepFor } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readRollingSealed } from './repo-rolling.ts';
import { rollingPassIds } from './repo-rolling-reads.ts';
import { scanCodeBarcodeIndexes } from './rolling-emit.ts';
import { rollingQuadKeys } from './rolling-keys.ts';
import { liveQuad, quadLocator } from './rolling-quad.ts';
import {
  SCAN_CODE_SENTINEL,
  type StoredPassJson,
  stripGuestJson,
  stripQuadJson,
} from './scan-code-at-rest.ts';
import { assertCodeForSentinel, openGuest, openStored, scanCodeOf } from './stored-pass-json.ts';

type Db = D1Database;

/** Only the barcode keys matter here, so the parsed pass.json of any caller fits. */
type BarcodeJson = { barcodes?: unknown; barcode?: unknown };

/** The passes among `passIds` that carry a rolling seed: one batched read per 90 ids. */
export function isRollingPass(db: Db, passIds: readonly string[]): Promise<Set<string>> {
  return rollingPassIds(db, passIds);
}

/** Every string that holds the code loses it, wherever it sits: field values, altText, nfc, userInfo, URLs. */
function redact(value: unknown, code: string): unknown {
  if (typeof value === 'string') return value.includes(code) ? value.split(code).join('') : value;
  if (Array.isArray(value)) return value.map((v) => redact(v, code));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, code)]));
  return value;
}

export interface HolderLog {
  log: { error(event: string, data: Record<string, unknown>): void };
  orgId: string;
}

/**
 * What a holder surface may show of a stored pass.json. A rolling pass never shows the static scan code
 * (D11): its barcode entries are dropped and every other string holding the code is stripped of it. If the
 * code is still there after that, the view is withheld (an empty pass) and `ROLLING_STATIC_BOUND` is logged.
 * Returns `json` itself when the pass does not roll.
 */
export function holderProjection<T extends BarcodeJson>(
  json: T,
  scanCode: string | null,
  rolling: boolean,
  logTo?: HolderLog,
): T {
  if (!rolling) return json;
  assertCodeForSentinel(json, scanCode);
  if (!scanCode) return json;
  // The stored form holds the sentinel where the code sits; it is dropped and stripped like the code.
  const needles = [scanCode, SCAN_CODE_SENTINEL];
  const out: BarcodeJson = { ...json };
  const at = [...new Set(needles.flatMap((n) => scanCodeBarcodeIndexes(json, n)))].sort(
    (a, b) => a - b,
  );
  if (Array.isArray(json.barcodes)) {
    const kept = json.barcodes.filter((_: unknown, i: number) => !at.includes(i));
    if (kept.length > 0) out.barcodes = kept;
    else delete out.barcodes;
  }
  if (at.includes(-1)) delete out.barcode;
  const redacted = needles.reduce((acc, n) => redact(acc, n), out as unknown) as T;
  const withheld = needles.some((n) => JSON.stringify(redacted).includes(n));
  if (!withheld && JSON.stringify(redacted) === JSON.stringify(out)) return redacted;
  // Something other than a barcode carried the code: stripped, or withheld when a key carries it.
  logTo?.log.error('holder.rolling_static_bound', {
    orgId: logTo.orgId,
    code: 'ROLLING_STATIC_BOUND',
  });
  return withheld ? ({} as T) : redacted;
}

/** `holderProjection` for one pass, reading whether it rolls; the code is the revealed one, whatever the column holds. */
export async function holderPassJson<T extends BarcodeJson>(
  ctx: Pick<ServiceContext, 'env' | 'log'>,
  pass: { id: string; orgId: string; scanCodeDigest: string | null },
  json: T,
): Promise<T> {
  const rolling = (await isRollingPass(ctx.env.DB, [pass.id])).has(pass.id);
  if (!rolling) return json;
  return holderProjection(json, await scanCodeOf(ctx, pass), true, {
    log: ctx.log,
    orgId: pass.orgId,
  });
}

/**
 * The pass.json a holder surface shows, from the stored form: a rolling pass's view never carries the
 * static code (`holderProjection`), any other carries the code opened from its seal. `code` is the
 * pass's already revealed code (`undefined` to reveal it here), so a caller that needs it too reveals once.
 */
export async function holderViewJson(
  ctx: Pick<ServiceContext, 'env' | 'log'>,
  pass: { id: string; orgId: string; scanCodeDigest: string | null },
  stored: StoredPassJson,
  rolling: boolean,
  code?: string | null,
  /** The barcode is withheld: neither Q nor a guest code is opened, their places are left empty. */
  withholdQuad = false,
): Promise<PassJson> {
  const base = withholdQuad ? stripGuestJson(stripQuadJson(stored)) : stored;
  if (!rolling) return openStored(ctx, pass, base, code);
  const revealed = code === undefined ? await scanCodeOf(ctx, pass) : code;
  return holderProjection<PassJson>(await openGuest(ctx, pass, base), revealed, true, {
    log: ctx.log,
    orgId: pass.orgId,
  });
}

/**
 * The typed QuadCode of a rolling pass right now (its locator, then this step's live part), as 8 characters for
 * the holder projection data only; null when the pass does not roll. Computed on the server, never stored.
 */
export async function holderQuadCode(
  ctx: Pick<ServiceContext, 'env' | 'clock'>,
  pass: { id: string; orgId: string; mode: string },
): Promise<string | null> {
  const row = await readRollingSealed(ctx.env.DB, pass.orgId, pass.mode, pass.id);
  if (!row?.quadLocRef) return null;
  const { master, seed, handle } = await rollingQuadKeys(ctx.env, await loadKekRing(ctx.env), row);
  const step = stepFor(ctx.clock.now(), periodFor('A', row.intervalS));
  return (await quadLocator(master, handle)) + (await liveQuad(master, seed, step));
}
