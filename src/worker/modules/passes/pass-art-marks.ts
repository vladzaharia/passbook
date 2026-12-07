import { ART_COMPOSITOR_VERSION } from '../../../passkit/art/compose.ts';
import { liveCodeCarrier, liveCodeGround } from '../../../passkit/art/live-code-geometry.ts';
import {
  type MarkedArtwork,
  markedArtworkKey,
  renderMarkedArtwork,
  renderMarkedThumbnail,
} from '../../../passkit/art/marks.ts';
import {
  ArtBudgetError,
  LIVE_CODE_DROPPED,
  liveCodeGeometryKey,
  TRUE_TAG_DROPPED,
} from '../../../passkit/art/render.ts';
import { trueTagArt, trueTagGeometryKey } from '../../../passkit/art/true-tag.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import { PngError } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseAssetName } from './assets.ts';
import { liveCodeArtOf, liveCodeVariant, variantRows } from './pass-art-live-code.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
import { bytesOf, colorsOf } from './pass-art-rows.ts';
import type { AssetRow } from './repo-history-assets.ts';

/** Same shared prefix as the LiveCode variants: content-keyed, so the keys never meet. */
const VARIANTS = '_variants';
const THUMBNAIL_NAME = /^thumbnail(@[23]x)?\.png$/;

/** The paint a marked template's passes carry, from the pass's own colours. */
export const trueTagArtOf = (template: ResolvedTemplate) => trueTagArt(colorsOf(template.passJson));

/** Logs a mark the compositor dropped to keep the art within budget, under the code it reported. */
export function logMarkDropped(
  ctx: ServiceContext,
  orgId: string,
  code: typeof LIVE_CODE_DROPPED | typeof TRUE_TAG_DROPPED,
): void {
  ctx.log.warn(
    code === LIVE_CODE_DROPPED ? 'pass.art_live_code_dropped' : 'pass.art_true_tag_dropped',
    { code, orgId },
  );
}

interface Who {
  orgId: string;
  passId: string;
}

/**
 * The art variant of a pass whose template has no `art` block: LiveCode alone (unchanged) unless the
 * template takes a TrueTag only, then the poster artwork pair or the thumbnail with the TrueTag mark
 * (and LiveCode's when the pass rolls). Shared by every pass of the template, except a holder's own
 * thumbnail, which stays under the pass prefix. Empty when nothing is drawn, when `spend` refuses a
 * fresh render (the next build adds it) or when it fails; the pass then ships its plain art.
 */
export async function markVariant(
  ctx: ServiceContext,
  who: Who,
  template: ResolvedTemplate,
  registry: TemplateRegistry,
  overrides: readonly AssetRow[],
  spend: () => boolean,
  marks: { rolling: boolean; marked: boolean },
): Promise<AssetRow[]> {
  if (!marks.marked)
    return liveCodeVariant(
      ctx,
      { ...who, rolling: marks.rolling },
      template,
      registry,
      overrides,
      spend,
    );
  const defer = { ...who, rolling: marks.rolling, marked: true };
  const open = async (name: string) =>
    template.assets.some((a) => a.name === name)
      ? bytesOf(await registry.openAsset(template, name))
      : null;
  const colors = colorsOf(template.passJson);
  const trueTag = trueTagArt(colors);
  let stage = 'store' as 'store' | 'render';
  try {
    if (overrides.some((a) => parseAssetName(a.name).slot === 'artwork')) return [];
    const [b2, b3] = await Promise.all([open('artwork@2x.png'), open('artwork@3x.png')]);
    const names = template.assets.map((a) => a.name);
    if (liveCodeCarrier(false, names) === 'lockup' && b2 && b3) {
      const req: MarkedArtwork = {
        base: { 2: b2, 3: b3 },
        liveCode: marks.rolling ? liveCodeArtOf(template, liveCodeGround(colors.background)) : null,
        trueTag,
      };
      const key = await markedArtworkKey(req);
      const prefix = passArtPrefix(who.orgId, VARIANTS);
      const files = ([2, 3] as const).map((scale) => ({
        name: `artwork@${scale}x.png`,
        r2Key: `${prefix}${key}@${scale}x.png`,
        scale,
      }));
      return await variantRows(ctx, defer, files, spend, undefined, (f) => {
        stage = 'render';
        const bytes = renderMarkedArtwork(req, f.scale);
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
    const liveCodeInk = marks.rolling ? colors.foreground : null;
    const key = await sha1Hex(
      new TextEncoder().encode(
        JSON.stringify([
          ART_COMPOSITOR_VERSION,
          'marks-badge',
          liveCodeInk,
          liveCodeInk ? await liveCodeGeometryKey('mark', 14) : null,
          trueTag,
          await trueTagGeometryKey(),
          await Promise.all(live.map(async (s) => [s.name, await sha1Hex(s.bytes)])),
        ]),
      ),
    );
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
    return await variantRows(ctx, defer, files, spend, own.length > 0 ? prefix : undefined, (f) => {
      stage = 'render';
      const bytes = renderMarkedThumbnail(f.source as Uint8Array, f.scale, {
        liveCodeInk,
        trueTag,
      });
      stage = 'store';
      return bytes;
    });
  } catch (error) {
    if (error instanceof ArtBudgetError) {
      // The marks never cost the pass its art: it ships without them.
      logMarkDropped(ctx, who.orgId, TRUE_TAG_DROPPED);
      if (marks.rolling) logMarkDropped(ctx, who.orgId, LIVE_CODE_DROPPED);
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
