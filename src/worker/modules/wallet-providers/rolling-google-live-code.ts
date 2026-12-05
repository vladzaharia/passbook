import { WHITE } from '../../../passkit/art/color.ts';
import { ART_COMPOSITOR_VERSION } from '../../../passkit/art/compose.ts';
import { drawLiveCode } from '../../../passkit/art/mark.ts';
import { LIVE_CODE_SIZE } from '../../../passkit/art/placement.ts';
import {
  ART_BASE_MAX_PIXELS,
  ART_MAX_BYTES,
  encodeArt,
  liveCodeGeometryKey,
} from '../../../passkit/art/render.ts';
import { decodePng } from '../../../passkit/stamps/png.ts';
import { LIVE_CODE_COPY } from '../../../shared/copy/live-code.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { openWalletArt, storeWalletArt, walletArtExists } from './assets.ts';
import type { GoogleGenericProjection } from './google-projection.ts';

/** Google shows at most 10 text modules (`MAX_MODULES`). */
const MODULE_CAP = 10;
/** The hero renders at the card's width; the lockup sits 16, 12 in from its top-left (plan 1.3). */
const CARD_W = 358;
const LOCKUP_AT = { x: 16, y: 12 } as const;

export const GOOGLE_LIVE_CODE_MODULE_ID = 'live-code';

export interface LiveCodeModule {
  projection: GoogleGenericProjection;
  /** Set when the last template module made room for the LiveCode one: a difference to report. */
  dropped?: string;
}

/** The human number alone, or '' when the static barcode carried none or carried the scan code itself. */
export function googleAlternateText(projection: GoogleGenericProjection): string {
  const barcode = projection.barcode as { value?: unknown; alternateText?: unknown } | undefined;
  const text = barcode?.alternateText;
  if (typeof text !== 'string' || !text || text === barcode?.value) return '';
  return LIVE_CODE_COPY.altText(text);
}

/** LiveCode is the first text module; at the cap the last template module is dropped, never LiveCode. */
export function withLiveCodeModule(projection: GoogleGenericProjection): LiveCodeModule {
  const held = Array.isArray(projection.textModulesData)
    ? (projection.textModulesData as { id?: unknown }[]).filter(
        (m) => m.id !== GOOGLE_LIVE_CODE_MODULE_ID,
      )
    : [];
  const dropped = held.length >= MODULE_CAP ? held[held.length - 1] : undefined;
  const modules = [
    { id: GOOGLE_LIVE_CODE_MODULE_ID, header: LIVE_CODE_COPY.name, body: LIVE_CODE_COPY.detail },
    ...held.slice(0, MODULE_CAP - 1),
  ];
  return {
    projection: { ...projection, textModulesData: modules } as GoogleGenericProjection,
    ...(dropped
      ? {
          dropped: `Google shows ${MODULE_CAP} text modules: "${String(dropped.id)}" was left off for LiveCode.`,
        }
      : {}),
  };
}

const HERO_PATH = /^(.*\/w\/i\/)([0-9a-f]{64})\.png$/u;

/**
 * The hero with the mono lockup drawn on it, a content-keyed copy in the public art prefix. No hero, or one that
 * is not template art, gets no lockup and is returned as is. The key names the compositor, the mark geometry and
 * the source hero, so a repeat write reads the stored copy.
 */
export async function withLiveCodeHero(
  ctx: ServiceContext,
  orgId: string,
  projection: GoogleGenericProjection,
): Promise<GoogleGenericProjection> {
  const { env } = ctx;
  const hero = projection.heroImage as { sourceUri?: { uri?: unknown } } | undefined;
  const uri = hero?.sourceUri?.uri;
  const match = typeof uri === 'string' ? HERO_PATH.exec(uri) : null;
  if (!hero || !match) return projection;
  const [, prefix, source] = match as unknown as [string, string, string];
  const height = LIVE_CODE_SIZE.default;
  const key = await sha256Hex(
    JSON.stringify([
      'google-hero-live-code',
      ART_COMPOSITOR_VERSION,
      source,
      LOCKUP_AT,
      height,
      await liveCodeGeometryKey('lockup', height),
    ]),
  );
  try {
    if (!(await walletArtExists(env, key))) {
      const original = await openWalletArt(env, source);
      if (!original) return projection;
      const bytes = new Uint8Array(await original.arrayBuffer());
      const img = decodePng(bytes, ART_BASE_MAX_PIXELS);
      const s = img.width / CARD_W;
      drawLiveCode(
        img,
        'lockup',
        { x: LOCKUP_AT.x * s, y: LOCKUP_AT.y * s, height: height * s, size: height },
        WHITE,
      );
      await storeWalletArt(env, key, encodeArt(img, Math.max(ART_MAX_BYTES, bytes.length)));
    }
  } catch (error) {
    // The hero is decoration: a hero that cannot take the lockup ships as it was.
    ctx.log.warn('wallet.google_rolling_hero_skipped', {
      orgId,
      code: 'WALLET_GOOGLE_ROLLING_HERO_SKIPPED',
      error: (error as Error).name,
    });
    return projection;
  }
  return {
    ...projection,
    heroImage: { ...hero, sourceUri: { ...hero.sourceUri, uri: `${prefix}${key}.png` } },
  } as GoogleGenericProjection;
}
