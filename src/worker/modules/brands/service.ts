import type { z } from 'zod';
import type {
  Brand,
  BrandBrandingInputSchema,
  BrandSlotsSchema,
} from '../../../shared/contracts/brands.ts';
import { OrgBrandingSchema } from '../../../shared/contracts/orgs.ts';
import type { Actor } from '../../platform/context.ts';
import { entitlementsOf, requireEntitled } from '../../platform/entitlements.ts';
import { ConflictError, FeatureLimitError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { managedIdentityCount } from '../identities/repo-provision.ts';
import { getOrgRow } from '../orgs/repo.ts';
import {
  archiveBrand,
  type BrandRow,
  brandHasLiveIdentity,
  countActiveBrands,
  getBrand,
  insertBrand,
  listBrands,
  updateBrand,
} from './repo.ts';

type Input = z.infer<typeof BrandBrandingInputSchema>;
type Slots = z.infer<typeof BrandSlotsSchema>;

function parseBranding(text: string): Brand['branding'] {
  const parsed = OrgBrandingSchema.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : {};
}

const assetUrl = (base: string, slot: 'logo' | 'icon', branding: Brand['branding']) => {
  const image = branding[slot];
  return image ? `${base}/${slot}/3x?v=${image.sha}` : null;
};

function toDto(row: BrandRow): Brand {
  const branding = parseBranding(row.branding);
  return {
    id: row.id,
    default: false,
    name: row.name,
    branding,
    logoUrl: assetUrl(`/api/v1/orgs/${row.org_id}/brands/${row.id}/branding`, 'logo', branding),
    iconUrl: assetUrl(`/api/v1/orgs/${row.org_id}/brands/${row.id}/branding`, 'icon', branding),
    status: row.status,
    apple: null,
    google: null,
    templates: row.templates,
    passes: 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

/** The stored images as written, with their storage versions; the parsed DTO strips them. */
function pickImages(text: string) {
  const { logo, icon } = JSON.parse(text) as { logo?: unknown; icon?: unknown };
  return { ...(logo ? { logo } : {}), ...(icon ? { icon } : {}) };
}

async function limitOf(ctx: ServiceContext, orgId: string): Promise<number | null> {
  const limit = (await entitlementsOf(ctx, orgId))['identity.managed'];
  return typeof limit === 'number' ? limit : null;
}

/** The org holds one slot of `identity.managed`; each active brand takes another. */
async function maxBrands(ctx: ServiceContext, orgId: string): Promise<number> {
  await requireEntitled(ctx, orgId, 'identity.managed');
  const limit = await limitOf(ctx, orgId);
  return limit === null ? Number.MAX_SAFE_INTEGER : Math.max(0, limit - 1);
}

export async function listOrgBrands(
  ctx: ServiceContext,
  orgId: string,
  q: { cursor?: string | undefined; limit: number },
): Promise<{ items: Brand[]; nextCursor: string | null; slots: Slots }> {
  const org = await getOrgRow(ctx.env.DB, orgId);
  if (!org) throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const rows = await listBrands(ctx.env.DB, orgId, { after: q.cursor, limit: q.limit + 1 });
  const page = rows.slice(0, q.limit);
  const [limit, apple, google, active] = await Promise.all([
    limitOf(ctx, orgId),
    managedIdentityCount(ctx.env.DB, orgId, 'apple'),
    managedIdentityCount(ctx.env.DB, orgId, 'google'),
    countActiveBrands(ctx.env.DB, orgId),
  ]);
  const orgItem: Brand = {
    id: null,
    default: true,
    name: org.name,
    branding: parseBranding(org.branding),
    logoUrl: assetUrl(`/api/v1/orgs/${orgId}/branding`, 'logo', parseBranding(org.branding)),
    iconUrl: assetUrl(`/api/v1/orgs/${orgId}/branding`, 'icon', parseBranding(org.branding)),
    status: 'active',
    apple: null,
    google: null,
    templates: 0,
    passes: 0,
    createdAt: null,
    updatedAt: null,
    revision: 0,
  };
  return {
    items: [...(q.cursor ? [] : [orgItem]), ...page.map(toDto)],
    nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
    slots: { limit, apple, google, brands: active },
  };
}

async function requireBrand(ctx: ServiceContext, orgId: string, id: string): Promise<BrandRow> {
  const row = await getBrand(ctx.env.DB, orgId, id);
  if (!row) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  return row;
}

export async function readBrand(ctx: ServiceContext, orgId: string, id: string): Promise<Brand> {
  return toDto(await requireBrand(ctx, orgId, id));
}

export async function createBrand(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  input: { name: string; branding?: Input },
): Promise<Brand> {
  const max = await maxBrands(ctx, orgId);
  const id = ctx.ids.id();
  const ok = await insertBrand(ctx.env.DB, ctx, {
    id,
    orgId,
    name: input.name,
    branding: JSON.stringify(input.branding ?? {}),
    maxBrands: max,
    now: ctx.clock.now(),
    audit: {
      ...auditActor(actor),
      orgId,
      action: 'brand.created',
      targetType: 'brand',
      targetId: id,
      detail: { name: input.name },
    },
  });
  if (!ok) {
    const limit = await limitOf(ctx, orgId);
    throw new FeatureLimitError({
      key: 'identity.managed',
      limit: limit ?? 0,
      used: (await countActiveBrands(ctx.env.DB, orgId)) + 1,
    });
  }
  return readBrand(ctx, orgId, id);
}

/** A rename of a brand that holds a live managed identity: the name sits in what Apple and Google show for it. */
export async function renameNeedsStepUp(
  ctx: ServiceContext,
  orgId: string,
  id: string,
  name: string | undefined,
): Promise<boolean> {
  if (name === undefined) return false;
  const row = await getBrand(ctx.env.DB, orgId, id);
  return !!row && row.name !== name && (await brandHasLiveIdentity(ctx.env.DB, orgId, id));
}

export async function patchBrand(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  id: string,
  input: { name?: string; branding?: Input; expectedRevision: number },
): Promise<Brand> {
  const row = await requireBrand(ctx, orgId, id);
  if (row.revision !== input.expectedRevision || row.status !== 'active')
    throw new ConflictError('The brand changed. Reload and retry.', 'BRAND_CHANGED');
  const name = input.name ?? row.name;
  const ok = await updateBrand(ctx.env.DB, ctx, {
    id,
    orgId,
    name,
    // The look is set here; the images have their own endpoints and survive an edit.
    branding: input.branding
      ? JSON.stringify({ ...input.branding, ...pickImages(row.branding) })
      : row.branding,
    revision: row.revision,
    now: ctx.clock.now(),
    audit: {
      ...auditActor(actor),
      orgId,
      action: name === row.name ? 'brand.updated' : 'brand.renamed',
      targetType: 'brand',
      targetId: id,
      detail: {
        name,
        ...(name === row.name ? {} : { from: row.name, to: name }),
        fields: Object.keys(input).filter((k) => k !== 'expectedRevision'),
      },
    },
  });
  if (!ok) throw new ConflictError('The brand changed. Reload and retry.', 'BRAND_CHANGED');
  return readBrand(ctx, orgId, id);
}

/** Archives a brand; refused while a template (later: a pass or an ID) still uses it. Archiving twice is a no-op. */
export async function removeBrand(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  id: string,
): Promise<Brand> {
  const row = await requireBrand(ctx, orgId, id);
  if (row.status === 'archived') return toDto(row);
  const ok = await archiveBrand(ctx.env.DB, ctx, {
    id,
    orgId,
    now: ctx.clock.now(),
    audit: {
      ...auditActor(actor),
      orgId,
      action: 'brand.archived',
      targetType: 'brand',
      targetId: id,
      detail: { name: row.name },
    },
  });
  if (!ok)
    throw new ConflictError(
      'Move this brand’s templates and passes to another brand first.',
      'BRAND_IN_USE',
    );
  return readBrand(ctx, orgId, id);
}
