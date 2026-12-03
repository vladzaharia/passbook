import { quoteFigures } from '../../../shared/billing/quote/figures.ts';
import type { Catalog } from '../../../shared/catalog/types.ts';
import type { QuoteFigures, QuoteInput } from '../../../shared/contracts/quotes.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { latestPublishedVersion, loadCatalog } from './repo-catalog.ts';

/** The figures on the latest published catalog, with the version they were worked out on. */
export async function figuresFor(
  ctx: ServiceContext,
  input: QuoteInput,
): Promise<{ figures: QuoteFigures; catalogVersion: number; catalog: Catalog }> {
  const version = await latestPublishedVersion(ctx.env.DB);
  if (!version) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const [{ catalog }, settings] = await Promise.all([
    loadCatalog(ctx.env.DB, version),
    getPlatformSettings(ctx),
  ]);
  return {
    catalogVersion: version.version,
    catalog,
    figures: quoteFigures(
      catalog,
      input,
      settings['billing.quoteGuide'],
      settings['billing.costModel'],
    ),
  };
}

/** The Enterprise guide's Price step on the published catalog and the platform's guide and cost model. Writes nothing. */
export async function estimateQuote(ctx: ServiceContext, input: QuoteInput): Promise<QuoteFigures> {
  return (await figuresFor(ctx, input)).figures;
}
