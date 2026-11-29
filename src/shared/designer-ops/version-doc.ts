import { readStamps } from '@/shared/designer-ops/apply-stamps.ts';
import { type DesignDoc, type DraftAsset, isRecord } from '@/shared/designer-ops/doc.ts';
import { assetsPayload } from '@/shared/designer-ops/images.ts';

/** A file of a saved version, as the server lists it. */
interface ServerAsset {
  name: string;
  slot: string;
  scale: 1 | 2 | 3;
  size: number;
  width?: number | undefined;
  height?: number | undefined;
  sha1: string;
}

/** The server's file list (with hashes) as the designer's assets; none of them carries bytes. */
export function mergeAssets(server: readonly ServerAsset[]): DraftAsset[] {
  return server.map((a) => ({
    name: a.name,
    slot: a.slot,
    scale: a.scale,
    size: a.size,
    width: a.width,
    height: a.height,
    sha1: a.sha1,
  }));
}

/** A saved version as the designer's documents. */
export function docOfVersion(v: {
  passJson: Record<string, unknown>;
  manifest: unknown;
  assets: readonly ServerAsset[];
}): DesignDoc {
  return {
    passJson: structuredClone(v.passJson),
    manifest: structuredClone(v.manifest) as Record<string, unknown>,
    assets: mergeAssets(v.assets),
  };
}

/** The live check builds the slider's count, so the header reads what the strip shows. */
function withPreviewCount(doc: DesignDoc, count: number | undefined): DesignDoc['manifest'] {
  const view = readStamps(doc);
  if (!view || count === undefined) return doc.manifest;
  const sample = isRecord(doc.manifest.sample) ? doc.manifest.sample : {};
  return { ...doc.manifest, sample: { ...sample, [view.input]: count } };
}

/** The versions endpoint's request body for a designer document: the designer's save and its check. */
export const versionBody = <E extends { dryRun?: boolean }>(
  doc: DesignDoc,
  extra: E,
  previewCount?: number,
) => ({
  passJson: doc.passJson,
  manifest: extra.dryRun ? withPreviewCount(doc, previewCount) : doc.manifest,
  assets: assetsPayload(doc.assets),
  ...extra,
});
