import type { z } from 'zod';
import type {
  CatalogVersionDetailSchema,
  CatalogVersionListSchema,
  PublicCatalogSchema,
} from '../../../shared/contracts/index.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  getVersionRow,
  latestPublishedVersion,
  listVersionRows,
  loadCatalog,
} from './repo-catalog.ts';

type PublicCatalog = z.infer<typeof PublicCatalogSchema>;

/** The latest published version, sellable and listed rows only; the quote floor and the switches stay internal. */
export async function getPublicCatalog(ctx: ServiceContext): Promise<PublicCatalog> {
  const row = await latestPublishedVersion(ctx.env.DB);
  if (!row) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const { catalog: c } = await loadCatalog(ctx.env.DB, row);
  return {
    version: c.version,
    currency: c.currency,
    plans: c.plans
      .filter((p) => p.sellable || p.quoted)
      .map(({ quoteFloorMinor: _floor, ...p }) => p),
    addons: c.addons.filter((a) => a.sellable),
    eventPass: c.eventPass,
    groups: c.groups,
    rows: c.rows.filter((r) => r.listed),
    terms: c.terms,
  } as PublicCatalog;
}

export async function listCatalogVersions(
  ctx: ServiceContext,
): Promise<z.infer<typeof CatalogVersionListSchema>> {
  const rows = await listVersionRows(ctx.env.DB);
  return {
    items: rows.map((r) => ({
      version: r.version,
      status: r.status,
      createdAt: r.created_at,
      publishedAt: r.published_at,
    })),
    nextCursor: null,
  };
}

export async function getCatalogVersion(
  ctx: ServiceContext,
  version: number,
): Promise<z.infer<typeof CatalogVersionDetailSchema>> {
  const row = await getVersionRow(ctx.env.DB, version);
  if (!row) throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  const { catalog: c, planValues } = await loadCatalog(ctx.env.DB, row);
  return {
    version: row.version,
    status: row.status,
    createdAt: row.created_at,
    publishedAt: row.published_at,
    plans: c.plans,
    planValues,
    addons: c.addons,
    eventPass: c.eventPass,
    groups: c.groups,
    rows: c.rows,
    switches: c.switches,
    terms: c.terms,
  } as z.infer<typeof CatalogVersionDetailSchema>;
}
