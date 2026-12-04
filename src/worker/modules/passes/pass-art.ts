import { type ArtColors, parseColor, type Rgb } from '../../../passkit/art/compose.ts';
import {
  ArtBudgetError,
  artKey,
  artScales,
  decodeArtPhoto,
  renderArt,
} from '../../../passkit/art/render.ts';
import { crc32 } from '../../../passkit/index.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import { PngError } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { PassJson, Personalization } from '../../../passkit/types.ts';
import { isJobContext, type ServiceContext } from '../../platform/service-context.ts';
import { parseAssetName } from './assets.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
import type { AssetRow } from './repo-history-assets.ts';

/**
 * Fresh renders one context may pay for, about a second of CPU each: a request stays fast, a job's
 * longer CPU limit takes more. Past it the base art ships until the pass's next build.
 */
export const ART_MISS_BUDGET = { request: 2, job: 12 } as const;
const misses = new WeakMap<ServiceContext, number>();

interface Who {
  orgId: string;
  passId: string;
  personalization: Personalization;
}

const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(stream).arrayBuffer());

const colorsOf = (passJson: PassJson): ArtColors => {
  const pick = (v: unknown, d: Rgb) => parseColor(v) ?? d;
  return {
    background: pick(passJson.backgroundColor, [20, 20, 22]),
    foreground: pick(passJson.foregroundColor, [255, 255, 255]),
    label: pick(passJson.labelColor, [255, 255, 255]),
  };
};

/**
 * The artwork overrides for a template with an `art` block: base art plus the holder's photo, or the
 * layer's fallback. Cached by content key in R2. When none ships, the pass's earlier art is deleted so
 * a photo the holder took out does not stay behind. Failures log a classified code with no values.
 * Templates without an `art` block return at once, with no R2 call.
 */
export async function passArt(
  ctx: ServiceContext,
  who: Who,
  /** The resolved template with the org's branding on its pass.json colours. */
  template: ResolvedTemplate,
  registry: TemplateRegistry,
  /** The member photo's row. */
  photo: AssetRow | null,
  /** The pass's own uploads: an uploaded artwork wins over the composed one. */
  overrides: readonly AssetRow[],
): Promise<AssetRow[]> {
  const art = template.manifest.art;
  const layer = art?.layers[0];
  if (!art || !layer) return [];
  if (overrides.some((a) => parseAssetName(a.name).slot === 'artwork'))
    return clearPassArt(ctx, who);
  let stage: 'store' | 'render' = 'store';
  try {
    const open = async (name: string) => {
      const entry = template.assets.find((a) => a.name === name);
      return entry ? bytesOf(await registry.openAsset(template, name)) : null;
    };
    const [b2, b3] = await Promise.all([open('artwork@2x.png'), open('artwork@3x.png')]);
    if (!b2 || !b3) return await clearPassArt(ctx, who);
    const object = photo ? await ctx.env.BUCKET.get(photo.r2Key) : null;
    const name = who.personalization[layer.fallback.input];
    const render = {
      art,
      colors: colorsOf(template.passJson),
      name: typeof name === 'string' ? name : '',
      base: { 2: b2, 3: b3 },
      photo: object ? new Uint8Array(await object.arrayBuffer()) : null,
    };
    const key = await artKey(render);
    const prefix = passArtPrefix(who.orgId, who.passId);
    const keys = artScales(render).map((scale) => ({
      scale,
      r2Key: `${prefix}${key}@${scale}x.png`,
    }));
    const held = await Promise.all(keys.map((k) => ctx.env.BUCKET.get(k.r2Key)));
    let files: Uint8Array[];
    if (held.every((h) => h !== null))
      files = await Promise.all(held.map(async (h) => new Uint8Array(await h.arrayBuffer())));
    else {
      const used = misses.get(ctx) ?? 0;
      if (used >= (isJobContext(ctx) ? ART_MISS_BUDGET.job : ART_MISS_BUDGET.request)) {
        ctx.log.warn('pass.art_deferred', { code: 'PASS_ART_DEFERRED', orgId: who.orgId });
        return await clearPassArt(ctx, who);
      }
      misses.set(ctx, used + 1);
      stage = 'render';
      const pic = decodeArtPhoto(render);
      files = keys.map((k) => renderArt(render, k.scale, pic));
      stage = 'store';
      await Promise.all(
        keys.map((k, i) =>
          ctx.env.BUCKET.put(k.r2Key, files[i] as Uint8Array, {
            httpMetadata: { contentType: 'image/png', cacheControl: 'private, no-store' },
          }),
        ),
      );
      // A render replaced older ones: keep one generation per pass.
      await deleteArtExcept(ctx.env.BUCKET, prefix, new Set(keys.map((k) => k.r2Key)));
    }
    return await Promise.all(keys.map((k, i) => rowOf(k.scale, k.r2Key, files[i] as Uint8Array)));
  } catch (error) {
    const code =
      error instanceof ArtBudgetError
        ? 'PASS_ART_OVER_BUDGET'
        : error instanceof PngError
          ? 'PASS_ART_DECODE'
          : stage === 'render'
            ? 'PASS_ART_RENDER'
            : 'PASS_ART_STORE';
    ctx.log.error('pass.art_fallback', { code, orgId: who.orgId, templateId: template.id });
    return clearPassArt(ctx, who);
  }
}

async function rowOf(scale: 2 | 3, r2Key: string, bytes: Uint8Array): Promise<AssetRow> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    name: `artwork@${scale}x.png`,
    r2Key,
    sha1: await sha1Hex(bytes),
    size: bytes.length,
    width: view.getUint32(16),
    height: view.getUint32(20),
    crc32: crc32(bytes),
    createdAt: 0,
  };
}

async function deleteArtExcept(bucket: R2Bucket, prefix: string, keep: Set<string>) {
  const { objects } = await bucket.list({ prefix });
  const stale = objects.map((o) => o.key).filter((k) => !keep.has(k));
  if (stale.length > 0) await bucket.delete(stale);
}

/** No composed art ships: drop the pass's earlier art. A failure is logged; the pass purge removes it. */
async function clearPassArt(ctx: ServiceContext, who: Who): Promise<AssetRow[]> {
  try {
    await deletePassArt(ctx.env.BUCKET, who.orgId, who.passId);
  } catch {
    ctx.log.error('pass.art_clear_failed', { code: 'PASS_ART_CLEAR', orgId: who.orgId });
  }
  return [];
}

/** The R2 keys of a pass's composed artwork. */
export async function passArtKeys(
  bucket: R2Bucket,
  orgId: string,
  passId: string,
): Promise<string[]> {
  const { objects } = await bucket.list({ prefix: passArtPrefix(orgId, passId) });
  return objects.map((o) => o.key);
}

/** Deletes every composed artwork of a pass. */
export async function deletePassArt(
  bucket: R2Bucket,
  orgId: string,
  passId: string,
): Promise<void> {
  const keys = await passArtKeys(bucket, orgId, passId);
  if (keys.length > 0) await bucket.delete(keys);
}
