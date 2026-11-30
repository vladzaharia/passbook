import {
  CalibrationParamsSchema,
  CalibrationQuerySchema,
  PrintDesignDetailSchema,
  PrintDesignGetQuerySchema,
  PrintDesignIdParamsSchema,
  PrintDesignListQuerySchema,
  PrintDesignListResponseSchema,
  PrintDesignPreviewSchema,
} from '../../../shared/contracts/print-designs.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { calibrationPdf } from './calibration.ts';
import { getDesign, listDesigns } from './catalogue.ts';
import { previewPdf } from './preview.ts';

/** Mount at /api/v1/orgs. Whoever may print passes for the org (passes:operate, or a passes:write key of it) takes the card. */
export const printDesignsRoutes = createRouter();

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
    const bytes = await calibrationPdf(serviceContext(c).env.ASSETS, size);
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

const auth = { scope: 'passes:write', capability: 'passes:operate' } as const;

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'get',
    auth,
    path: '/{orgId}/print-designs',
    params: CalibrationParamsSchema,
    query: PrintDesignListQuerySchema,
    response: PrintDesignListResponseSchema,
    summary: 'List the print designs that fit a template, best first',
  },
  async (c) => {
    await tenantAuthorityOf(
      serviceContext(c),
      authOf(c),
      c.req.valid('param').orgId,
      'passes:operate',
    );
    return c.json(listDesigns(c.req.valid('query')), 200);
  },
);

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'post',
    auth,
    path: '/{orgId}/print-designs/preview',
    params: CalibrationParamsSchema,
    body: PrintDesignPreviewSchema,
    summary: 'A sample print of a design as a PDF',
  },
  async (c) => {
    await tenantAuthorityOf(
      serviceContext(c),
      authOf(c),
      c.req.valid('param').orgId,
      'passes:operate',
    );
    const bytes = await previewPdf(serviceContext(c).env.ASSETS, c.req.valid('json'));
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
    method: 'get',
    auth,
    path: '/{orgId}/print-designs/{id}',
    params: PrintDesignIdParamsSchema,
    query: PrintDesignGetQuerySchema,
    response: PrintDesignDetailSchema,
    summary: 'One print design, with its slots at a size',
  },
  async (c) => {
    const { orgId, id } = c.req.valid('param');
    await tenantAuthorityOf(serviceContext(c), authOf(c), orgId, 'passes:operate');
    return c.json(getDesign(id, c.req.valid('query').size), 200);
  },
);
