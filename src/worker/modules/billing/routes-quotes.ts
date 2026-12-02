import { QuoteFiguresSchema, QuoteInputSchema } from '../../../shared/contracts/quotes.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { estimateQuote } from './service-quotes.ts';

/** Mount at /api/v1/platform. The Enterprise pricing guide (10-plan.md §5a.4). */
export const platformQuoteRoutes = createRouter();

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes/estimate',
    summary:
      'Work out the floor, suggested and list-equivalent prices for Enterprise terms; saves nothing',
    body: QuoteInputSchema,
    response: QuoteFiguresSchema,
    codes: ['CATALOG_NOT_FOUND'],
    auth: { platform: 'platform:catalog', key: true, money: true },
  },
  async (c) => c.json(await estimateQuote(serviceContext(c), c.req.valid('json'))),
);
