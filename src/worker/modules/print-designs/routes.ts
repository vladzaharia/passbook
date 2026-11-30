import { CalibrationQuerySchema } from '../../../shared/contracts/print-designs.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { calibrationPdf } from './calibration.ts';

export const printDesignsRoutes = createRouter();

register(
  printDesignsRoutes,
  'print-designs',
  {
    method: 'get',
    auth: { platform: 'platform:status' },
    path: '/calibration.pdf',
    summary: 'The card printer calibration card as a PDF',
    query: CalibrationQuerySchema,
  },
  async (c) => {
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
