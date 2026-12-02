import type { z } from 'zod';
import type {
  SetTemplateBrandResponseSchema,
  TemplateBrandPreviewSchema,
} from '../../../shared/contracts/template-brand.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getBrand } from '../brands/repo.ts';
import { audit, authorizeTemplateMutation } from './mutations.ts';
import type { TemplateRow } from './repo.ts';
import { liveBrandFacts, setTemplateBrand } from './repo-mutations.ts';
import { detail, loadTemplate } from './service.ts';

type Result = z.infer<typeof SetTemplateBrandResponseSchema>;
type Preview = z.infer<typeof TemplateBrandPreviewSchema>;

/** A brand of another org, an archived one, or any brand on a global template is a missing brand. */
async function assertBrand(ctx: ServiceContext, row: TemplateRow, brandId: string | null) {
  if (brandId === null) return;
  const brand = row.orgId ? await getBrand(ctx.env.DB, row.orgId, brandId) : null;
  if (brand?.status !== 'active') throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
}

/** Sets the template's draft brand. Live passes keep the brand of their release until a Live release. */
export async function setBrand(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  id: string,
  brandId: string | null,
): Promise<Result> {
  const row = await loadTemplate(ctx, auth, id);
  const authority = await authorizeTemplateMutation(ctx, auth, row, 'templates:author');
  if (row.origin === 'baked')
    throw new ForbiddenError(
      'Baked templates cannot be changed. Clone it first.',
      'TEMPLATE_BAKED',
    );
  await assertBrand(ctx, row, brandId);
  if (row.brandId !== brandId) {
    if (!(await setTemplateBrand(ctx, row, brandId, authority, ctx.clock.now())))
      throw new ConflictError('The template changed. Reload and retry.', 'TEMPLATE_CONFLICT');
    await audit(ctx, auth, row, 'template.brand', { from: row.brandId, to: brandId });
  }
  return { template: await detail(ctx, auth, id) };
}

/** How many Live passes a brand change leaves on the brand they carry. */
export async function brandPreview(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  id: string,
  brandId: string | null,
): Promise<Preview> {
  const row = await loadTemplate(ctx, auth, id);
  await assertBrand(ctx, row, brandId);
  const live = await liveBrandFacts(ctx.env.DB, id);
  return {
    livePassesStay: live.brandId === brandId ? 0 : live.passes,
    stayBrandId: live.brandId,
    livePasses: live.passes,
  };
}
