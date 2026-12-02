import type { z } from 'zod';
import type {
  BrandingSlotSchema,
  OrgBrandingSchema,
  UploadBrandingImageSchema,
} from '../../../shared/contracts/orgs.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { checkedImagePair } from '../orgs/branding.ts';
import { queueSupersededKeys } from '../orgs/branding-gc.ts';
import { imagesFromBinding } from '../templates/images-binding.ts';
import { type BrandRow, getBrand, updateBrand } from './repo.ts';

type Slot = z.infer<typeof BrandingSlotSchema>;
type Branding = z.infer<typeof OrgBrandingSchema>;
type Upload = z.infer<typeof UploadBrandingImageSchema>;
type Stored = Partial<Record<Slot, { storageVersion?: string }>>;

const SCALES = [3, 2] as const;

/** Immutable per upload, scoped by org and brand: `orgs/<org>/brands/<brand>/branding/versions/<v>/<slot>@<scale>x.png`. */
export const brandImageKey = (
  orgId: string,
  brandId: string,
  slot: Slot,
  scale: 2 | 3,
  v: string,
) => `orgs/${orgId}/brands/${brandId}/branding/versions/${v}/${slot}@${scale}x.png`;

const changed = () => new ConflictError('The brand changed. Reload and retry.', 'BRAND_CHANGED');

async function requireActive(ctx: ServiceContext, orgId: string, id: string): Promise<BrandRow> {
  const row = await getBrand(ctx.env.DB, orgId, id);
  if (!row) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  if (row.status !== 'active') throw changed();
  return row;
}

async function commit(
  ctx: ServiceContext,
  actor: Actor,
  row: BrandRow,
  slot: Slot,
  next: Branding,
  change: unknown,
  archivedOk = false,
): Promise<boolean> {
  return updateBrand(ctx.env.DB, ctx, {
    archivedOk,
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    branding: JSON.stringify(next),
    revision: row.revision,
    now: ctx.clock.now(),
    audit: {
      ...auditActor(actor),
      orgId: row.org_id,
      action: 'brand.updated',
      targetType: 'brand',
      targetId: row.id,
      detail: { name: row.name, fields: [`branding.${slot}`], change },
    },
  });
}

const stored = (row: BrandRow) => JSON.parse(row.branding) as Branding & Stored;

/** Never-referenced objects of a failed upload: deleted at once. */
async function dropKeys(ctx: ServiceContext, keys: string[]) {
  await Promise.allSettled(keys.map((key) => ctx.env.BUCKET.delete(key)));
}

const keysOf = (row: BrandRow, slot: Slot) => {
  const v = stored(row)[slot]?.storageVersion;
  return v ? SCALES.map((scale) => brandImageKey(row.org_id, row.id, slot, scale, v)) : [];
};

/** Stores a brand's logo or icon at @3x and @2x under the same rules as the organization's, then points the brand at it. */
export async function putBrandImage(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  brandId: string,
  slot: Slot,
  upload: Upload,
): Promise<void> {
  const row = await requireActive(ctx, orgId, brandId);
  const { x3, x2, size } = await checkedImagePair(
    imagesFromBinding(ctx.env.IMAGES, ctx.log),
    slot,
    upload,
  );
  const storageVersion = await sha256Hex(ctx.ids.token());
  const keys = SCALES.map((scale) => brandImageKey(orgId, brandId, slot, scale, storageVersion));
  let committed = false;
  try {
    for (const scale of SCALES) {
      const bytes = scale === 3 ? x3 : x2;
      if (bytes)
        await ctx.env.BUCKET.put(
          brandImageKey(orgId, brandId, slot, scale, storageVersion),
          bytes,
          {
            httpMetadata: { contentType: 'image/png' },
          },
        );
    }
    const image = { sha: await sha256Hex(x3), ...size, storageVersion };
    committed = await commit(ctx, actor, row, slot, { ...stored(row), [slot]: image }, image.sha);
    if (!committed) throw changed();
  } catch (error) {
    if (!committed) await dropKeys(ctx, keys);
    throw error;
  }
  await queueSupersededKeys(ctx, orgId, keysOf(row, slot));
}

export async function deleteBrandImage(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  brandId: string,
  slot: Slot,
): Promise<void> {
  // An archived brand still serves its logo, so a takedown must not need it un-archived.
  const row = await getBrand(ctx.env.DB, orgId, brandId);
  if (!row) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  if (!stored(row)[slot]) return;
  const { [slot]: _gone, ...rest } = stored(row);
  if (!(await commit(ctx, actor, row, slot, rest, null, true))) throw changed();
  await queueSupersededKeys(ctx, orgId, keysOf(row, slot));
}

export async function getBrandImage(
  ctx: ServiceContext,
  orgId: string,
  brandId: string,
  slot: Slot,
  scale: 2 | 3,
): Promise<ArrayBuffer> {
  const row = await getBrand(ctx.env.DB, orgId, brandId);
  if (!row) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  const version = stored(row)[slot]?.storageVersion;
  const object = version
    ? await ctx.env.BUCKET.get(brandImageKey(orgId, brandId, slot, scale, version))
    : null;
  if (!object) throw new NotFoundError('Image not found.', 'IMAGE_NOT_FOUND');
  return object.arrayBuffer();
}
