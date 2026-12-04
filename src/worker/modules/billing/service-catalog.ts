import type { z } from 'zod';
import {
  CatalogVersionDetailSchema,
  type CatalogVersionListSchema,
  PublicCatalogSchema,
} from '../../../shared/contracts/index.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  getVersionRow,
  latestPublishedVersion,
  listVersionRows,
  loadCatalog,
  type VersionRow,
} from './repo-catalog.ts';

type PublicCatalog = z.infer<typeof PublicCatalogSchema>;

const PAGE = 50;

/** The latest published version, sellable and listed rows only; the quote floor and the switches stay internal. */
export async function getPublicCatalog(ctx: ServiceContext): Promise<PublicCatalog> {
  const row = await latestPublishedVersion(ctx.env.DB);
  if (!row) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const { catalog: c } = await loadCatalog(ctx.env.DB, row);
  return PublicCatalogSchema.parse({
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
  });
}

export async function listCatalogVersions(
  ctx: ServiceContext,
  cursor?: string,
): Promise<z.infer<typeof CatalogVersionListSchema>> {
  const before = cursor && /^\d{1,9}$/.test(cursor) ? Number(cursor) : Number.MAX_SAFE_INTEGER;
  const rows = await listVersionRows(ctx.env.DB, before, PAGE + 1);
  const page = rows.slice(0, PAGE);
  return {
    items: page.map((r) => ({
      version: r.version,
      status: r.status,
      createdAt: r.created_at,
      publishedAt: r.published_at,
    })),
    nextCursor: rows.length > PAGE ? String(page[PAGE - 1]?.version) : null,
  };
}

export async function getCatalogVersion(
  ctx: ServiceContext,
  version: number,
): Promise<z.infer<typeof CatalogVersionDetailSchema>> {
  const row = await getVersionRow(ctx.env.DB, version);
  if (!row) throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  return versionDetail(ctx.env.DB, row);
}

export async function versionDetail(
  db: D1Database,
  row: VersionRow,
  withNewer = true,
): Promise<z.infer<typeof CatalogVersionDetailSchema>> {
  const { catalog: c, planValues } = await loadCatalog(db, row, withNewer);
  return CatalogVersionDetailSchema.parse({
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
  });
}
