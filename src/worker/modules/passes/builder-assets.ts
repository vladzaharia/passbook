import { crc32 } from '../../../passkit/index.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type { AssetEntry } from '../../../passkit/types.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { brandingFiles } from '../orgs/branding-files.ts';
import { parseAssetName, replacedBy } from './assets.ts';
import type { TenantBranding } from './branding.ts';
import type { AssetRow } from './repo-history-assets.ts';

export async function withOverrides(
  template: ResolvedTemplate,
  registry: TemplateRegistry,
  bucket: R2Bucket,
  overrides: AssetRow[],
): Promise<{ template: ResolvedTemplate; registry: TemplateRegistry }> {
  if (overrides.length === 0) return { template, registry };
  const replaced = replacedBy(overrides.map((a) => a.name));
  const entries: AssetEntry[] = [];
  for (const a of overrides) {
    const { slot, scale } = parseAssetName(a.name);
    entries.push({
      name: a.name,
      slot,
      scale,
      override: true,
      size: a.size,
      sha1: a.sha1,
      crc32: a.crc32 ?? (await legacyCrc(bucket, a)),
      ...(a.width ? { width: a.width } : {}),
      ...(a.height ? { height: a.height } : {}),
      source: { kind: 'r2', key: a.r2Key },
    });
  }
  const byName = new Map(overrides.map((a) => [a.name, a.r2Key]));
  return {
    template: {
      ...template,
      assets: [...template.assets.filter((a) => !replaced(a.name)), ...entries],
    },
    registry: {
      list: (query) => registry.list(query),
      resolve: (id, version) => registry.resolve(id, version),
      async openAsset(t, name) {
        const key = byName.get(name);
        if (!key) return registry.openAsset(t, name);
        const object = await bucket.get(key);
        if (!object) throw new NotFoundError(`Image ${name} is missing.`, 'ASSET_NOT_FOUND');
        return object.body;
      },
    },
  };
}

/** Rows uploaded before the crc32 column existed. */
async function legacyCrc(bucket: R2Bucket, a: AssetRow): Promise<number> {
  const object = await bucket.get(a.r2Key);
  if (!object) throw new NotFoundError(`Image ${a.name} is missing.`, 'ASSET_NOT_FOUND');
  return crc32(new Uint8Array(await object.arrayBuffer()));
}

/** The org's uploaded logo and icon as asset rows (digests read from the stored PNGs). */
async function brandingRows(
  bucket: R2Bucket,
  orgId: string,
  branding: TenantBranding,
): Promise<AssetRow[]> {
  const files = await brandingFiles(bucket, orgId, branding.images);
  return Promise.all(
    files.map(async (f) => {
      const object = await bucket.get(f.r2Key);
      if (!object) throw new NotFoundError(`Image ${f.name} is missing.`, 'ASSET_NOT_FOUND');
      const bytes = new Uint8Array(await object.arrayBuffer());
      return {
        name: f.name,
        r2Key: f.r2Key,
        sha1: await sha1Hex(bytes),
        size: bytes.length,
        width: f.width,
        height: f.height,
        crc32: crc32(bytes),
        createdAt: 0,
      };
    }),
  );
}

/** Org branding fills the slots a per-pass override leaves; overrides win. */
export async function brandedOverrides(
  bucket: R2Bucket,
  orgId: string,
  overrides: AssetRow[],
  branding: TenantBranding,
): Promise<AssetRow[]> {
  if (branding.images.length === 0) return overrides;
  const taken = replacedBy(overrides.map((a) => a.name));
  const rows = await brandingRows(bucket, orgId, branding);
  return [...overrides, ...rows.filter((b) => !taken(b.name))];
}
