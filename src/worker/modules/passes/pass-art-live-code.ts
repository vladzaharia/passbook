import { ART_COMPOSITOR_VERSION } from '../../../passkit/art/compose.ts';
import {
  liveCodeCarrier,
  liveCodeGround,
  liveCodeInk,
} from '../../../passkit/art/live-code-geometry.ts';
import type { LiveCodeArt } from '../../../passkit/art/mark.ts';
import {
  ArtBudgetError,
  LIVE_CODE_DROPPED,
  liveCodeArtworkKey,
  liveCodeGeometryKey,
  renderLiveCodeArtwork,
  renderLiveCodeThumbnail,
} from '../../../passkit/art/render.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import { PngError } from '../../../passkit/stamps/png.ts';
import { liveCodePlacementOf } from '../../../passkit/template/live-code.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseAssetName } from './assets.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
import { bytesOf, colorsOf, deleteArtExcept, rowOf } from './pass-art-rows.ts';
import type { AssetRow } from './repo-history-assets.ts';
import { getPass } from './repo-read-pass.ts';

/** The mark for a template's own ground: the lockup's placement and its one mono ink. */
export function liveCodeArtOf(template: ResolvedTemplate, ground: 'dark' | 'light' | 'photo') {
  const art: LiveCodeArt = {
    placement: liveCodePlacementOf(template.manifest),
    ink: liveCodeInk(colorsOf(template.passJson).foreground, ground),
  };
  return art;
}

/** The shared variants live under the org's pass-art prefix, which org purge already covers; no pass has this id. */
export const VARIANTS = '_variants';
export const THUMBNAIL_NAME = /^thumbnail(@[23]x)?\.png$/;

const FIRST_BUILD_DELAY_S = 60;

interface Who {
  rolling?: boolean;
  /** The template's passes carry the TrueTag mark. */
  marked?: boolean;
  orgId: string;
  passId: string;
}

/**
 * The LiveCode variant of a pass's art when the template has no `art` block: the template's own poster
 * artwork with the lockup, shared by every pass of the template (content-keyed, outside the pass prefix);
 * or, on a legacy front, the pass's thumbnail with the badge. Empty when nothing carries the mark, when
 * `spend` refuses a fresh render (the budget is spent: the next build adds it) or when it fails; the pass
 * then ships its plain art. Failures log a classified code with no values.
 */
export async function liveCodeVariant(
  ctx: ServiceContext,
  who: Who,
  template: ResolvedTemplate,
  registry: TemplateRegistry,
  overrides: readonly AssetRow[],
  spend: () => boolean,
): Promise<AssetRow[]> {
  const open = async (name: string) =>
    template.assets.some((a) => a.name === name)
      ? bytesOf(await registry.openAsset(template, name))
      : null;
  let stage = 'store' as 'store' | 'render';
  try {
    const slots = new Set(overrides.map((a) => parseAssetName(a.name).slot));
    if (slots.has('artwork')) return [];
    const [b2, b3] = await Promise.all([open('artwork@2x.png'), open('artwork@3x.png')]);
    const colors = colorsOf(template.passJson);
    if (
      liveCodeCarrier(
        false,
        template.assets.map((a) => a.name),
      ) === 'lockup' &&
      b2 &&
      b3
    ) {
      const mark = liveCodeArtOf(template, liveCodeGround(colors.background));
      const base = { 2: b2, 3: b3 } as const;
      const key = await liveCodeArtworkKey({ base, mark });
      const prefix = passArtPrefix(who.orgId, VARIANTS);
      const files = ([2, 3] as const).map((scale) => ({
        name: `artwork@${scale}x.png`,
        r2Key: `${prefix}${key}@${scale}x.png`,
        scale,
      }));
      return await variantRows(ctx, who, files, spend, undefined, (f) => {
        stage = 'render';
        const bytes = renderLiveCodeArtwork({ base, mark }, f.scale);
        stage = 'store';
        return bytes;
      });
    }
    const own = overrides.filter((a) => parseAssetName(a.name).slot === 'thumbnail');
    const sources = await Promise.all(
      own.length > 0
        ? own.map(async (a) => ({
            name: a.name,
            bytes: new Uint8Array((await (await ctx.env.BUCKET.get(a.r2Key))?.arrayBuffer()) ?? []),
          }))
        : template.assets
            .filter((a) => THUMBNAIL_NAME.test(a.name))
            .map(async (a) => ({
              name: a.name,
              bytes: await bytesOf(await registry.openAsset(template, a.name)),
            })),
    );
    const live = sources.filter((s) => s.bytes.length > 0);
    if (live.length === 0) return [];
    const ink = colors.foreground;
    const key = await sha1Hex(
      new TextEncoder().encode(
        JSON.stringify([
          ART_COMPOSITOR_VERSION,
          'live-code-badge',
          ink,
          await liveCodeGeometryKey('mark', 14),
          await Promise.all(live.map(async (s) => [s.name, await sha1Hex(s.bytes)])),
        ]),
      ),
    );
    // A holder's own thumbnail is personal: it lives under the pass prefix and goes with the pass.
    const prefix =
      own.length > 0
        ? `${passArtPrefix(who.orgId, who.passId)}badge-`
        : `${passArtPrefix(who.orgId, VARIANTS)}badge-`;
    const files = live.map((s) => ({
      name: s.name,
      r2Key: `${prefix}${key}/${s.name}`,
      source: s.bytes,
      scale: parseAssetName(s.name).scale,
    }));
    return await variantRows(ctx, who, files, spend, own.length > 0 ? prefix : undefined, (f) => {
      stage = 'render';
      const bytes = renderLiveCodeThumbnail(f.source as Uint8Array, f.scale, ink);
      stage = 'store';
      return bytes;
    });
  } catch (error) {
    if (error instanceof ArtBudgetError) {
      // The mark never costs the pass its art: it ships without it.
      ctx.log.warn('pass.art_live_code_dropped', { code: LIVE_CODE_DROPPED, orgId: who.orgId });
      return [];
    }
    const code =
      error instanceof PngError
        ? 'PASS_ART_DECODE'
        : stage === 'render'
          ? 'PASS_ART_RENDER'
          : 'PASS_ART_STORE';
    ctx.log.error('pass.art_fallback', { code, orgId: who.orgId, templateId: template.id });
    return [];
  }
}

/**
 * A build past its render budget ships without the mark, and an Apple fetch only re-signs the stored
 * package, so a rolling or TrueTag-marked pass queues the forced republish of the existing job path to build it again.
 * The version is the one that publish will make, so the job still runs when it arrives after it.
 */
export async function deferArt(
  ctx: ServiceContext,
  who: { orgId: string; passId: string; rolling?: boolean; marked?: boolean },
): Promise<void> {
  ctx.log.warn('pass.art_deferred', { code: 'PASS_ART_DEFERRED', orgId: who.orgId });
  if (!who.rolling && !who.marked) return;
  try {
    const pass = await getPass(ctx.env.DB, who.passId);
    // A first build has no row yet: the job waits for it to commit and then rebuilds from version 1.
    await ctx.env.JOBS.send(
      { kind: 'channel.apple_bump', passId: who.passId, version: (pass?.version ?? 0) + 1 },
      pass ? undefined : { delaySeconds: FIRST_BUILD_DELAY_S },
    );
  } catch (error) {
    // The pass keeps the art it has; the rebuild is the only thing lost.
    ctx.log.error('pass.art_rebuild_enqueue_failed', {
      code: 'PASS_ART_REBUILD_ENQUEUE',
      orgId: who.orgId,
      error,
    });
  }
}

/** The rows of a variant's files: held ones read back, else rendered and stored in one counted miss. */
export async function variantRows<
  F extends { name: string; r2Key: string; scale: 1 | 2 | 3; source?: Uint8Array },
>(
  ctx: ServiceContext,
  who: Who,
  files: readonly F[],
  spend: () => boolean,
  /** A per-pass prefix to keep to this generation; shared variants are content-keyed and stay. */
  personalPrefix: string | undefined,
  render: (file: F) => Uint8Array,
): Promise<AssetRow[]> {
  const held = await Promise.all(files.map((f) => ctx.env.BUCKET.get(f.r2Key)));
  let bytes: Uint8Array[];
  if (held.every((h) => h !== null))
    bytes = await Promise.all(held.map(async (h) => new Uint8Array(await h.arrayBuffer())));
  else {
    if (!spend()) {
      await deferArt(ctx, who);
      return [];
    }
    bytes = files.map(render);
    await Promise.all(
      files.map((f, i) =>
        ctx.env.BUCKET.put(f.r2Key, bytes[i] as Uint8Array, {
          httpMetadata: { contentType: 'image/png', cacheControl: 'private, no-store' },
        }),
      ),
    );
    if (personalPrefix)
      await deleteArtExcept(ctx.env.BUCKET, personalPrefix, new Set(files.map((f) => f.r2Key)));
  }
  return Promise.all(files.map((f, i) => rowOf(f.name, f.r2Key, bytes[i] as Uint8Array)));
}
