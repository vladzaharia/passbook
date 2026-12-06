import { luma, type Rgb } from '../../../passkit/art/color.ts';
import { ART_COMPOSITOR_VERSION } from '../../../passkit/art/compose.ts';
import { drawLiveCode, liveCodeInk } from '../../../passkit/art/mark.ts';
import { LIVE_CODE_SIZE } from '../../../passkit/art/placement.ts';
import {
  ART_BASE_MAX_PIXELS,
  ART_MAX_BYTES,
  ArtBudgetError,
  encodeArt,
  liveCodeGeometryKey,
  opaque,
} from '../../../passkit/art/render.ts';
import { decodePng, encodePng, PngError, type Rgba } from '../../../passkit/stamps/png.ts';
import { MAX_MODULES } from '../../../passkit/wallets/google/limits.ts';
import { LIVE_CODE_COPY } from '../../../shared/copy/live-code.ts';
import { liveCodeSvg } from '../../../shared/live-code-mark.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { openWalletArt, storeWalletArt, walletArtExists } from './assets.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import { recordProjectionArt } from './repo-projection-art.ts';

/** The hero renders at the card's width; the lockup sits 16, 12 in from its top-left (plan 1.3). */
const CARD_W = 358;
const LOCKUP_AT = { x: 16, y: 12 } as const;

export const GOOGLE_LIVE_CODE_MODULE_ID = 'live-code';

export interface LiveCodeModule {
  projection: GoogleGenericProjection;
  /** Set when a projection written without the compile-time module lost its last module to LiveCode. */
  dropped?: string;
}

/** The human number alone, or '' when the static barcode carried none or carried the scan code itself. */
export function googleAlternateText(projection: GoogleGenericProjection): string {
  const barcode = projection.barcode as { value?: unknown; alternateText?: unknown } | undefined;
  const text = barcode?.alternateText;
  const scanCode = typeof barcode?.value === 'string' ? barcode.value : '';
  // The static code never leaves in the human number: an alt text that carries it is dropped (as `withRollingCode` does).
  if (typeof text !== 'string' || !text || (scanCode && text.includes(scanCode))) return '';
  return LIVE_CODE_COPY.altText(text);
}

/** The compiled LiveCode module comes out of a write that carries no rolling code (held badge, no sealed row). */
export function withoutLiveCodeModule(
  projection: GoogleGenericProjection,
): GoogleGenericProjection {
  if (!Array.isArray(projection.textModulesData)) return projection;
  const kept = (projection.textModulesData as { id?: unknown }[]).filter(
    (m) => m.id !== GOOGLE_LIVE_CODE_MODULE_ID,
  );
  if (kept.length === projection.textModulesData.length) return projection;
  const { textModulesData: _modules, ...rest } = projection;
  return (kept.length ? { ...rest, textModulesData: kept } : rest) as GoogleGenericProjection;
}

/** LiveCode is the first text module; at the cap the last template module is dropped, never LiveCode. */
export function withLiveCodeModule(projection: GoogleGenericProjection): LiveCodeModule {
  const all = Array.isArray(projection.textModulesData)
    ? (projection.textModulesData as { id?: unknown }[])
    : [];
  // A compiled module keeps its localized header and body; only a projection without one gets the bare copy.
  const own = all.find((m) => m.id === GOOGLE_LIVE_CODE_MODULE_ID);
  const held = all.filter((m) => m.id !== GOOGLE_LIVE_CODE_MODULE_ID);
  const dropped = held.length >= MAX_MODULES ? held[held.length - 1] : undefined;
  const modules = [
    own ?? {
      id: GOOGLE_LIVE_CODE_MODULE_ID,
      header: LIVE_CODE_COPY.name,
      body: LIVE_CODE_COPY.detail,
    },
    ...held.slice(0, MAX_MODULES - 1),
  ];
  return {
    projection: { ...projection, textModulesData: modules } as GoogleGenericProjection,
    ...(dropped
      ? {
          dropped: `Google shows ${MAX_MODULES} text modules: "${String(dropped.id)}" was left off for LiveCode.`,
        }
      : {}),
  };
}

const HERO_PATH = /^(.*\/w\/i\/)([0-9a-f]{64})\.png$/u;
/** Bump when the ink rule below changes: the ink follows from the source, so the key names the rule. */
const INK_RULE = 1;
/** The ink on a light hero: the dark the card uses for text. */
const DARK_INK: Rgb = [28, 28, 30];

/** Dark or light ink for the lockup box, from the hero's mean luminance under it (LC-A1's `liveCodeInk`). */
function heroInk(img: Rgba, box: { x: number; y: number; w: number; h: number }): Rgb {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(img.width, Math.ceil(box.x + box.w));
  const y1 = Math.min(img.height, Math.ceil(box.y + box.h));
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      sum += luma([img.data[i] as number, img.data[i + 1] as number, img.data[i + 2] as number]);
      n++;
    }
  return liveCodeInk(DARK_INK, n > 0 && sum / n < 0.5 ? 'dark' : 'light');
}

/** Full colour while it fits the budget (a photo bands when paletted); the palette only as the fallback. */
function encodeHero(img: Rgba, limit: number): Uint8Array {
  const full = encodePng(img);
  if (full.length <= limit) return full;
  if (!opaque(img)) throw new ArtBudgetError('The hero is over its size budget.');
  return encodeArt(img, limit);
}

const renders = new WeakMap<ServiceContext, Map<string, Promise<boolean>>>();

type HeroLog = { orgId: string; candidateId?: string };

async function renderHero(
  ctx: ServiceContext,
  log: HeroLog,
  source: string,
  key: string,
): Promise<boolean> {
  const { env } = ctx;
  const fail = (level: 'warn' | 'error', event: string, code: string, error: unknown) => {
    ctx.log[level](event, { orgId: log.orgId, code, error: (error as Error).name });
    return false;
  };
  let bytes: Uint8Array;
  try {
    const original = await openWalletArt(env, source);
    if (!original) {
      ctx.log.warn('wallet.google_hero_source_missing', {
        orgId: log.orgId,
        code: 'WALLET_GOOGLE_HERO_SOURCE_MISSING',
      });
      return false;
    }
    bytes = new Uint8Array(await original.arrayBuffer());
  } catch (error) {
    return fail('error', 'wallet.google_hero_read_failed', 'WALLET_GOOGLE_HERO_READ', error);
  }
  let png: Uint8Array;
  try {
    const img = decodePng(bytes, ART_BASE_MAX_PIXELS);
    const height = LIVE_CODE_SIZE.default;
    const s = img.width / CARD_W;
    const width = Number(
      liveCodeSvg({ form: 'lockup', tone: 'mono', state: 'open', size: height }).viewBox.split(
        ' ',
      )[2],
    );
    const at = { x: LOCKUP_AT.x * s, y: LOCKUP_AT.y * s, height: height * s, size: height };
    const ink = heroInk(img, { x: at.x, y: at.y, w: (width * at.height) / 24, h: at.height });
    drawLiveCode(img, 'lockup', at, ink);
    png = encodeHero(img, Math.max(ART_MAX_BYTES, bytes.length));
  } catch (error) {
    if (error instanceof PngError)
      return fail('warn', 'wallet.google_hero_bad_png', 'WALLET_GOOGLE_HERO_BAD_PNG', error);
    if (error instanceof ArtBudgetError)
      return fail(
        'warn',
        'wallet.google_hero_over_budget',
        'WALLET_GOOGLE_HERO_OVER_BUDGET',
        error,
      );
    throw error;
  }
  try {
    await storeWalletArt(env, key, png);
  } catch (error) {
    return fail('error', 'wallet.google_hero_store_failed', 'WALLET_GOOGLE_HERO_STORE', error);
  }
  return true;
}

/**
 * The hero with the mono lockup drawn on it, a content-keyed copy in the public art prefix, set on the object
 * (a typed class holds its hero on the class, so `classHero` is the source when the object has none). No hero, or
 * one that is not template art, gets no lockup. The key names the compositor, the mark geometry, the ink rule and
 * the source hero, so a repeat write finds the stored copy without decoding, and concurrent writes of one hero
 * render it once. The copy is recorded against the candidate so a template purge deletes it.
 */
export async function withLiveCodeHero(
  ctx: ServiceContext,
  op: HeroLog,
  projection: GoogleGenericProjection,
  classHero?: unknown,
): Promise<GoogleGenericProjection> {
  const hero = (projection.heroImage ?? classHero) as { sourceUri?: { uri?: unknown } } | undefined;
  const uri = hero?.sourceUri?.uri;
  const match = typeof uri === 'string' ? HERO_PATH.exec(uri) : null;
  if (!hero || !match) return projection;
  const [, prefix, source] = match as unknown as [string, string, string];
  const height = LIVE_CODE_SIZE.default;
  const key = await sha256Hex(
    JSON.stringify([
      'google-hero-live-code',
      ART_COMPOSITOR_VERSION,
      INK_RULE,
      source,
      LOCKUP_AT,
      height,
      await liveCodeGeometryKey('lockup', height),
    ]),
  );
  let ready = await walletArtExists(ctx.env, key);
  if (!ready) {
    const held = renders.get(ctx) ?? new Map<string, Promise<boolean>>();
    renders.set(ctx, held);
    const pending = held.get(key) ?? renderHero(ctx, op, source, key);
    held.set(key, pending);
    ready = await pending;
  }
  if (!ready) return projection;
  if (op.candidateId)
    await recordProjectionArt(ctx.env.DB, {
      candidateId: op.candidateId,
      hashes: [key],
      now: ctx.clock.now(),
    });
  return {
    ...projection,
    heroImage: { ...hero, sourceUri: { ...hero.sourceUri, uri: `${prefix}${key}.png` } },
  } as GoogleGenericProjection;
}
