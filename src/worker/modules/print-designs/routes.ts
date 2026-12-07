import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import {
  CalibrationParamsSchema,
  CalibrationQuerySchema,
  PrintDesignDetailSchema,
  PrintDesignFitResponseSchema,
  PrintDesignFitSchema,
  PrintDesignGetQuerySchema,
  PrintDesignIdParamsSchema,
  PrintDesignListQuerySchema,
  PrintDesignListResponseSchema,
  PrintDesignPreviewSchema,
} from '../../../shared/contracts/print-designs.ts';
import { scopeCapability } from '../../platform/api-scopes.ts';
import { verifiedScopeOf } from '../../platform/auth-capability.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { orgSiteOf } from '../prints/pdf-spec-brand.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { getDesign, listDesigns } from './catalogue.ts';
import { fitPreview } from './fit.ts';
import { previewPdf } from './preview.ts';
import { resolveListQuery } from './template-context.ts';

/**
 * Mount at /api/v1/orgs. The calibration card is for whoever may print passes for the org. The
 * catalogue is for whoever works on templates (templates:read or more, or passes:write); a preview
 * for template authors and for those who print.
 */
export const printDesignsRoutes = createRouter();

type Ctx = Parameters<typeof tenantAuthorityOf>[0];
type Auth = Parameters<typeof tenantAuthorityOf>[1];

/** A key proves the capability its verified scope exercises; a session tries each in turn. */
async function authorize(
  ctx: Ctx,
  auth: Auth,
  orgId: string,
  sessionCapabilities: readonly OrgCapability[],
): Promise<void> {
  if (auth.kind === 'api_key') {
    const scope = verifiedScopeOf(auth);
    if (!scope || !(scope in scopeCapability)) throw new ForbiddenError();
    await tenantAuthorityOf(
      ctx,
      auth,
      orgId,
      scopeCapability[scope as keyof typeof scopeCapability],
    );
    return;
  }
  let denied: unknown;
  for (const capability of sessionCapabilities) {
    try {
      await tenantAuthorityOf(ctx, auth, orgId, capability);
      return;
    } catch (error) {
      // Only a refusal moves on to the next capability; anything else is the caller's answer.
      if (!(error instanceof ForbiddenError)) throw error;
      denied = error;
    }
  }
  throw denied;
}

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'get',
    auth: { scope: 'passes:write', capability: 'passes:operate' },
    path: '/{orgId}/print-designs/calibration.pdf',
    params: CalibrationParamsSchema,
    summary: 'The card printer calibration card as a PDF',
    query: CalibrationQuerySchema,
  },
  async (c) => {
    await tenantAuthorityOf(
      serviceContext(c),
      authOf(c),
      c.req.valid('param').orgId,
      'passes:operate',
    );
    const { size } = c.req.valid('query');
    const bytes = await (await import('./calibration.ts')).calibrationPdf(
      serviceContext(c).env.ASSETS,
      size,
    );
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'cache-control': 'private, no-store',
        'content-disposition': `attachment; filename="calibration-${size}.pdf"`,
        'x-content-type-options': 'nosniff',
      },
    });
  },
);

const READ = ['templates:read', 'templates:write', 'passes:write'] as const;
const PREVIEW = ['templates:write', 'passes:write'] as const;

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'get',
    auth: { scope: READ },
    path: '/{orgId}/print-designs',
    params: CalibrationParamsSchema,
    query: PrintDesignListQuerySchema,
    response: PrintDesignListResponseSchema,
    summary: 'List the print designs that fit a template, best first',
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { orgId } = c.req.valid('param');
    await authorize(ctx, authOf(c), orgId, ['templates:read']);
    return c.json(listDesigns(await resolveListQuery(ctx, orgId, c.req.valid('query'))), 200);
  },
);

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'post',
    auth: { scope: PREVIEW, feature: { key: 'print', testWaived: true } },
    path: '/{orgId}/print-designs/preview',
    params: CalibrationParamsSchema,
    body: PrintDesignPreviewSchema,
    binary: 'application/pdf',
    summary: 'A sample print of a design as a PDF',
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { orgId } = c.req.valid('param');
    await authorize(ctx, authOf(c), orgId, ['templates:author', 'passes:operate']);
    if (!(await getPlatformSettings(ctx))['print.enabled'])
      throw new ConflictError('Printing is off.', 'PRINTING_OFF');
    await enforceRateLimit(ctx.env, 'RL_TEMPLATE_UPLOAD', `print-preview:org:${orgId}`);
    const bytes = await previewPdf(ctx.env.ASSETS, c.req.valid('json'));
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'cache-control': 'private, no-store',
        'content-disposition': 'attachment; filename="print-preview.pdf"',
        'x-content-type-options': 'nosniff',
      },
    });
  },
);

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'post',
    auth: { scope: PREVIEW, feature: { key: 'print', testWaived: true } },
    path: '/{orgId}/print-designs/fit',
    params: CalibrationParamsSchema,
    body: PrintDesignFitSchema,
    response: PrintDesignFitResponseSchema,
    summary: 'What fitting and the save checks say about blocks on a design, without saving',
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { orgId } = c.req.valid('param');
    await authorize(ctx, authOf(c), orgId, ['templates:author', 'passes:operate']);
    await enforceRateLimit(ctx.env, 'RL_TEMPLATE_UPLOAD', `print-preview:org:${orgId}`);
    // Layout facts on sample content: no PDF and no pass data, so it skips print.enabled.
    const site = (await orgSiteOf(ctx, orgId)) ?? null;
    return c.json(fitPreview(c.req.valid('json'), site), 200);
  },
);

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'get',
    auth: { scope: READ },
    path: '/{orgId}/print-designs/{id}',
    params: PrintDesignIdParamsSchema,
    query: PrintDesignGetQuerySchema,
    response: PrintDesignDetailSchema,
    summary: 'One print design, with its slots at a size',
  },
  async (c) => {
    const { orgId, id } = c.req.valid('param');
    await authorize(serviceContext(c), authOf(c), orgId, ['templates:read']);
    const { size, faces } = c.req.valid('query');
    return c.json(getDesign(id, size, undefined, undefined, faces), 200);
  },
);
