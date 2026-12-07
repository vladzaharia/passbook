import {
  ArtBudgetError,
  artKey,
  artScales,
  decodeArtPhoto,
  LIVE_CODE_DROPPED,
  renderArt,
  TRUE_TAG_DROPPED,
} from '../../../passkit/art/render.ts';
import { PngError } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { Personalization } from '../../../passkit/types.ts';
import { trueTagMarked } from '../../../shared/true-tag-mark.ts';
import { isJobContext, type ServiceContext } from '../../platform/service-context.ts';
import { parseAssetName } from './assets.ts';
import { deferArt, liveCodeArtOf } from './pass-art-live-code.ts';
import { logMarkDropped, markVariant, trueTagArtOf } from './pass-art-marks.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
import { bytesOf, colorsOf, deleteArtExcept, rowOf } from './pass-art-rows.ts';
import type { AssetRow } from './repo-history-assets.ts';

/**
 * Fresh renders one context may pay for, about a second of CPU each, so a request stays fast and a job
 * step stays well under its CPU limit. A bulk page resets it and ends early when it is spent
 * (`artBudgetSpent`), so no pass of a bulk run ships without its art. Past it elsewhere, the pass keeps
 * its earlier art of the same photo, or the base art, until its next build.
 */
export const ART_MISS_BUDGET = { request: 2, job: 6 } as const;
const misses = new WeakMap<ServiceContext, number>();

const missLimit = (ctx: ServiceContext) =>
  isJobContext(ctx) ? ART_MISS_BUDGET.job : ART_MISS_BUDGET.request;

/** Starts a fresh miss budget, for a unit of work with its own CPU limit such as one bulk page. */
export const resetArtBudget = (ctx: ServiceContext): void => void misses.delete(ctx);

/** True once the context has paid for every fresh render it may. */
export const artBudgetSpent = (ctx: ServiceContext): boolean =>
  (misses.get(ctx) ?? 0) >= missLimit(ctx);

interface Who {
  orgId: string;
  passId: string;
  personalization: Personalization;
  /** The pass has an active `pass_rolling` row: its art carries the LiveCode mark. */
  rolling?: boolean;
}

/** Takes one fresh render from the context's budget; false when it is spent. */
function spendMiss(ctx: ServiceContext): boolean {
  if (artBudgetSpent(ctx)) return false;
  misses.set(ctx, (misses.get(ctx) ?? 0) + 1);
  return true;
}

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
  const marked = trueTagMarked(template.manifest.scan);
  if (!art || !layer)
    return who.rolling || marked
      ? markVariant(ctx, who, template, registry, overrides, () => spendMiss(ctx), {
          rolling: !!who.rolling,
          marked,
        })
      : [];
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
      liveCode: who.rolling ? liveCodeArtOf(template, 'photo') : null,
      trueTag: marked ? trueTagArtOf(template) : null,
    };
    // The photo's own hash leads the name, so a deferred build can keep art of the same photo only.
    const generation = `${passArtPrefix(who.orgId, who.passId)}${photo?.sha1.slice(0, 16) ?? 'none'}-`;
    const key = await artKey(render);
    const keys = artScales(render).map((scale) => ({
      scale,
      r2Key: `${generation}${key}@${scale}x.png`,
    }));
    const held = await Promise.all(keys.map((k) => ctx.env.BUCKET.get(k.r2Key)));
    let files: Uint8Array[];
    if (held.every((h) => h !== null))
      files = await Promise.all(held.map(async (h) => new Uint8Array(await h.arrayBuffer())));
    else {
      if (!spendMiss(ctx)) {
        await deferArt(ctx, { ...who, marked });
        const kept = await heldArt(ctx.env.BUCKET, generation);
        return kept.length > 0 ? kept : await clearPassArt(ctx, who);
      }
      stage = 'render';
      const pic = decodeArtPhoto(render);
      files = keys.map((k) =>
        renderArt(render, k.scale, pic, (code) => {
          // The compositor drops every mark at once and reports LiveCode first.
          logMarkDropped(ctx, who.orgId, code);
          if (code === LIVE_CODE_DROPPED && marked)
            logMarkDropped(ctx, who.orgId, TRUE_TAG_DROPPED);
        }),
      );
      stage = 'store';
      await Promise.all(
        keys.map((k, i) =>
          ctx.env.BUCKET.put(k.r2Key, files[i] as Uint8Array, {
            httpMetadata: { contentType: 'image/png', cacheControl: 'private, no-store' },
          }),
        ),
      );
      // A render replaced older ones: keep one generation per pass.
      await deleteArtExcept(
        ctx.env.BUCKET,
        passArtPrefix(who.orgId, who.passId),
        new Set(keys.map((k) => k.r2Key)),
      );
    }
    return await Promise.all(
      keys.map((k, i) => rowOf(`artwork@${k.scale}x.png`, k.r2Key, files[i] as Uint8Array)),
    );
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

/** The pass's earlier art of the same photo, one generation, as rows; empty when there is none. */
async function heldArt(bucket: R2Bucket, generation: string): Promise<AssetRow[]> {
  const { objects } = await bucket.list({ prefix: generation });
  const rows = await Promise.all(
    objects.map(async ({ key }) => {
      const scale = /@([23])x\.png$/.exec(key)?.[1];
      const object = scale ? await bucket.get(key) : null;
      if (!object) return null;
      return rowOf(`artwork@${scale}x.png`, key, new Uint8Array(await object.arrayBuffer()));
    }),
  );
  return rows.filter((r): r is AssetRow => r !== null);
}

/** No composed art ships: drop the pass's earlier art. A failure is logged; the pass purge removes it. */
async function clearPassArt(ctx: ServiceContext, who: Who): Promise<AssetRow[]> {
  try {
    await deletePassArt(ctx.env.BUCKET, who.orgId, who.passId);
  } catch (error) {
    ctx.log.error('pass.art_clear_failed', { code: 'PASS_ART_CLEAR', orgId: who.orgId, error });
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
