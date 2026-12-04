import { type ArtColors, parseColor, type Rgb } from '../../../passkit/art/compose.ts';
import { artKey, renderArt } from '../../../passkit/art/render.ts';
import { crc32 } from '../../../passkit/index.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { PassJson, Personalization } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseAssetName } from './assets.ts';
import type { AssetRow } from './repo-history-assets.ts';

/** The composed artwork of one pass: personal, so it lives under the pass's own prefix and goes with it. */
export const passArtPrefix = (orgId: string, passId: string) => `pass-art/${orgId}/${passId}/`;

const SCALES = [2, 3] as const;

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
 * layer's fallback. Cached by content key in R2. On any failure returns none (the base art ships)
 * and logs `PASS_ART_FALLBACK` with no values.
 */
export async function passArt(
  ctx: ServiceContext,
  who: { orgId: string; passId: string; personalization: Personalization },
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
  if (!art || !layer || overrides.some((a) => parseAssetName(a.name).slot === 'artwork')) return [];
  try {
    const open = async (name: string) => {
      const entry = template.assets.find((a) => a.name === name);
      return entry ? bytesOf(await registry.openAsset(template, name)) : null;
    };
    const [b2, b3] = await Promise.all([open('artwork@2x.png'), open('artwork@3x.png')]);
    if (!b2 || !b3) return [];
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
    const rows: AssetRow[] = [];
    let rendered = false;
    for (const scale of SCALES) {
      const r2Key = `${prefix}${key}@${scale}x.png`;
      const held = await ctx.env.BUCKET.get(r2Key);
      let bytes: Uint8Array;
      if (held) bytes = new Uint8Array(await held.arrayBuffer());
      else {
        bytes = renderArt(render, scale);
        rendered = true;
        await ctx.env.BUCKET.put(r2Key, bytes, {
          httpMetadata: { contentType: 'image/png', cacheControl: 'private, no-store' },
        });
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      rows.push({
        name: `artwork@${scale}x.png`,
        r2Key,
        sha1: await sha1Hex(bytes),
        size: bytes.length,
        width: view.getUint32(16),
        height: view.getUint32(20),
        crc32: crc32(bytes),
        createdAt: 0,
      });
    }
    // A render replaced older ones: keep one generation per pass.
    if (rendered) await deleteSuperseded(ctx.env.BUCKET, prefix, key);
    return rows;
  } catch {
    ctx.log.error('pass.art_fallback', {
      code: 'PASS_ART_FALLBACK',
      orgId: who.orgId,
      templateId: template.id,
    });
    return [];
  }
}

async function deleteSuperseded(bucket: R2Bucket, prefix: string, key: string): Promise<void> {
  const { objects } = await bucket.list({ prefix });
  const stale = objects.map((o) => o.key).filter((k) => !k.startsWith(`${prefix}${key}@`));
  if (stale.length > 0) await bucket.delete(stale);
}

/** Deletes every composed artwork of a pass (retention and pass delete). */
export async function deletePassArt(
  bucket: R2Bucket,
  orgId: string,
  passId: string,
): Promise<void> {
  const { objects } = await bucket.list({ prefix: passArtPrefix(orgId, passId) });
  if (objects.length > 0) await bucket.delete(objects.map((o) => o.key));
}
