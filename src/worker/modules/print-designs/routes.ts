import {
  CalibrationParamsSchema,
  CalibrationQuerySchema,
} from '../../../shared/contracts/print-designs.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { calibrationPdf } from './calibration.ts';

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
