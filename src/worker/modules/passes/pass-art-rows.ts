import { type ArtColors, parseColor, type Rgb } from '../../../passkit/art/compose.ts';
import { crc32 } from '../../../passkit/index.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { parseAssetName } from './assets.ts';
import type { AssetRow } from './repo-history-assets.ts';

export const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(stream).arrayBuffer());

/** The pass's art colours: its own background, foreground and label, with the platform's defaults. */
export const colorsOf = (passJson: PassJson): ArtColors => {
  const pick = (v: unknown, d: Rgb) => parseColor(v) ?? d;
  return {
    background: pick(passJson.backgroundColor, [20, 20, 22]),
    foreground: pick(passJson.foregroundColor, [255, 255, 255]),
    label: pick(passJson.labelColor, [255, 255, 255]),
  };
};

/** The asset row of a stored image, named by its slot file (`artwork@2x.png`). */
export async function rowOf(name: string, r2Key: string, bytes: Uint8Array): Promise<AssetRow> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    name,
    r2Key,
    sha1: await sha1Hex(bytes),
    size: bytes.length,
    width: view.getUint32(16),
    height: view.getUint32(20),
    crc32: crc32(bytes),
    createdAt: 0,
  };
}

/** Deletes the objects under `prefix` that are not in `keep`. */
export async function deleteArtExcept(bucket: R2Bucket, prefix: string, keep: Set<string>) {
  const { objects } = await bucket.list({ prefix });
  const stale = objects.map((o) => o.key).filter((k) => !keep.has(k));
  if (stale.length > 0) await bucket.delete(stale);
}

/** The pass's own images with the art variants on top: a variant of a slot (a badged thumbnail) replaces its image. */
export function withArt(overrides: readonly AssetRow[], art: readonly AssetRow[]): AssetRow[] {
  const slots = new Set(art.map((a) => parseAssetName(a.name).slot));
  return [...overrides.filter((a) => !slots.has(parseAssetName(a.name).slot)), ...art];
}

/** The pass's own images with the member photo in the thumbnail slot. */
export const withPhoto = (overrides: AssetRow[], photo: AssetRow | null): AssetRow[] =>
  photo
    ? [...overrides.filter((a) => parseAssetName(a.name).slot !== 'thumbnail'), photo]
    : overrides;
