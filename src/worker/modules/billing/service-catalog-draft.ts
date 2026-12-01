import type { z } from 'zod';
import { canonical, diffCatalogDocs } from '../../../shared/catalog/diff.ts';
import { checkCatalog } from '../../../shared/catalog/rules.ts';
import { BILLED_METERS, LADDER, SOFT_METERS } from '../../../shared/catalog/types.ts';
import {
  ENTITLEMENTS,
  type EntitlementKey,
  parseEntitlementValue,
} from '../../../shared/contracts/entitlements.ts';
import type {
  CatalogDiffSchema,
  CatalogDraftSchema,
  CatalogPatchSchema,
  CatalogValidationSchema,
} from '../../../shared/contracts/index.ts';
import type { Actor } from '../../platform/actor.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  getVersionRow,
  latestPublishedVersion,
  loadCatalog,
  type VersionRow,
} from './repo-catalog.ts';
import { draftVersionRow, insertDraft, maxVersion, patchDraftRows } from './repo-catalog-draft.ts';
import { versionDetail } from './service-catalog.ts';

type Patch = z.infer<typeof CatalogPatchSchema>;
type Draft = z.infer<typeof CatalogDraftSchema>;

/** A digest of everything an edit can change: the draft's rows, not its timestamps. */
export async function catalogEtag(detail: object): Promise<string> {
  const { createdAt: _c, publishedAt: _p, ...rest } = detail as Record<string, unknown>;
  const bytes = new TextEncoder().encode(canonical(rest));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `"${[...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}"`;
}

async function draftOf(ctx: ServiceContext, row: VersionRow): Promise<Draft> {
  const detail = await versionDetail(ctx.env.DB, row);
  return { ...detail, etag: await catalogEtag(detail) };
}

async function rowOf(ctx: ServiceContext, version: number): Promise<VersionRow> {
  const row = await getVersionRow(ctx.env.DB, version);
  if (!row) throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  return row;
}

/** A new draft, a copy of the latest published version. One draft at a time. */
export async function createDraft(ctx: ServiceContext, actor: Actor): Promise<Draft> {
  const current = await latestPublishedVersion(ctx.env.DB);
  if (!current) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const open = await draftVersionRow(ctx.env.DB);
  if (open)
    throw new ConflictError(
      `Draft ${open.version} is open. Edit it or publish it first.`,
      'CATALOG_DRAFT_EXISTS',
    );
  const version = (await maxVersion(ctx.env.DB)) + 1;
  try {
    await insertDraft(ctx, actor, version, current.version);
  } catch (e) {
    if (classifyD1Error(e)?.kind !== 'unique') throw e;
    throw new ConflictError(
      'A draft is open. Edit it or publish it first.',
      'CATALOG_DRAFT_EXISTS',
    );
  }
  const made = await draftVersionRow(ctx.env.DB);
  if (made?.version !== version)
    throw new ConflictError(
      'A draft is open. Edit it or publish it first.',
      'CATALOG_DRAFT_EXISTS',
    );
  ctx.log.info('catalog.draft_created', { version, from: current.version });
  return draftOf(ctx, await rowOf(ctx, version));
}

function checkRefs(patch: Patch, detail: Awaited<ReturnType<typeof versionDetail>>): void {
  const plans = new Set(detail.plans.map((p) => p.id));
  const addons = new Set(detail.addons.map((a) => a.id));
  const bad: string[] = [];
  const need = (set: Set<string>, ids: Iterable<string>, what: string) => {
    for (const id of ids) if (!set.has(id)) bad.push(`${what} ${id}`);
  };
  need(plans, Object.keys(patch.plans ?? {}), 'plan');
  need(plans, Object.keys(patch.planValues ?? {}), 'plan');
  need(plans, Object.keys(patch.removeValues ?? {}), 'plan');
  need(plans, Object.keys(patch.meters ?? {}), 'plan');
  need(addons, Object.keys(patch.addons ?? {}), 'add-on');
  for (const fields of Object.values(patch.addons ?? {}))
    need(plans, Object.keys(fields.plans ?? {}), 'plan');
  const meters = new Set<string>([...BILLED_METERS, ...SOFT_METERS]);
  for (const m of Object.values(patch.meters ?? {})) need(meters, Object.keys(m), 'meter');
  const ladder = new Set<string>(LADDER);
  for (const r of patch.rows ?? []) {
    if (r.ord >= detail.rows.length) bad.push(`row ${r.ord}`);
    need(ladder, Object.keys(r.cells ?? {}), 'cell plan');
  }
  if (bad.length)
    throw new ValidationError(`Unknown: ${bad.join(', ')}.`, [], 'CATALOG_PATCH_UNKNOWN');
  checkValues(patch);
}

/** Every entitlement key must exist and every value must parse for its kind; nothing malformed is stored. */
function checkValues(patch: Patch): void {
  const isKey = (k: string): k is EntitlementKey => Object.hasOwn(ENTITLEMENTS, k);
  const bad: string[] = [];
  for (const [plan, values] of Object.entries(patch.planValues ?? {}))
    for (const [key, value] of Object.entries(values)) {
      if (!isKey(key)) bad.push(`key ${key}`);
      else if (parseEntitlementValue(key, value) === undefined)
        bad.push(`value for ${plan}.${key}`);
      else if (patch.removeValues?.[plan]?.includes(key))
        bad.push(`${plan}.${key} set and removed`);
    }
  for (const [plan, keys] of Object.entries(patch.removeValues ?? {}))
    for (const key of keys) if (!isKey(key)) bad.push(`key ${key} (${plan})`);
  if (bad.length)
    throw new ValidationError(`Invalid: ${bad.join(', ')}.`, [], 'CATALOG_PATCH_INVALID');
}

/** Merge a patch into a draft. `ifMatch` is the etag of the version the editor saw. */
export async function patchDraft(
  ctx: ServiceContext,
  actor: Actor,
  version: number,
  ifMatch: string | undefined,
  patch: Patch,
): Promise<Draft> {
  if (!ifMatch) throw new AppError('IF_MATCH_REQUIRED', 428, 'Send the draft etag in If-Match.');
  const row = await rowOf(ctx, version);
  if (row.status !== 'draft')
    throw new ConflictError('A published version cannot be edited.', 'CATALOG_NOT_DRAFT');
  const detail = await versionDetail(ctx.env.DB, row);
  if (ifMatch.replace(/^W\//, '') !== (await catalogEtag(detail))) {
    ctx.log.warn('catalog.draft_conflict', { version, code: 'CATALOG_VERSION_CONFLICT' });
    throw new ConflictError('The draft changed. Reload it and retry.', 'CATALOG_VERSION_CONFLICT');
  }
  checkRefs(patch, detail);
  const statements = await patchDraftRows(ctx, actor, version, row.doc_json, patch, detail);
  ctx.log.info('catalog.draft_patched', { version, statements });
  return draftOf(ctx, await rowOf(ctx, version));
}

export async function validateVersion(
  ctx: ServiceContext,
  version: number,
): Promise<z.infer<typeof CatalogValidationSchema>> {
  const { catalog } = await loadCatalog(ctx.env.DB, await rowOf(ctx, version));
  const violations = checkCatalog(catalog);
  return { version, valid: !violations.some((v) => v.severity === 'error'), violations };
}

/** The cells of a version that differ from the latest published one. */
export async function diffAgainstCurrent(
  ctx: ServiceContext,
  version: number,
): Promise<z.infer<typeof CatalogDiffSchema>> {
  const row = await rowOf(ctx, version);
  const current = await latestPublishedVersion(ctx.env.DB);
  if (!current) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const [a, b] = await Promise.all([
    versionDetail(ctx.env.DB, current),
    versionDetail(ctx.env.DB, row),
  ]);
  const strip = ({ version: _v, status: _s, createdAt: _c, publishedAt: _p, ...rest }: typeof a) =>
    rest;
  return {
    version,
    against: current.version,
    changes: diffCatalogDocs(strip(a), strip(b)),
  };
}
