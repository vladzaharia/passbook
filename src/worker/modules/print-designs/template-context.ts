import type { PrintNeed } from '../../../passkit/print/roles.ts';
import { holderClassOf, resolvePaper } from '../../../passkit/template/paper.ts';
import type { PrintDesignListQuery } from '../../../shared/contracts/print-designs.ts';
import { styleOf } from '../../../shared/designer-ops/doc.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getTemplate, getVersion } from '../templates/repo.ts';
import type { ResolvedListQuery } from './catalogue.ts';

type Dict = Record<string, unknown>;
const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

const missing = (path: string) =>
  new ValidationError(
    'Give a template id, or a kind and a size.',
    [{ path, message: 'Required without a template id.', code: 'PRINT_QUERY' }],
    'PRINT_QUERY',
  );

/**
 * The list query as the catalogue takes it. With `templateId` the org's template gives the
 * blueprint, class, size and what it has; `kind`, `size` and `has` of the query win. Another
 * org's template is not found.
 */
export async function resolveListQuery(
  ctx: ServiceContext,
  orgId: string,
  q: PrintDesignListQuery,
): Promise<ResolvedListQuery> {
  const { templateId, ...rest } = q;
  if (!templateId) {
    if (!q.kind) throw missing('kind');
    if (!q.size) throw missing('size');
    return { ...rest, kind: q.kind, size: q.size };
  }
  const row = await getTemplate(ctx.env.DB, templateId);
  if (!row || (row.orgId !== null && row.orgId !== orgId) || row.status === 'deleted')
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  const number = row.headVersion ?? row.activeVersion;
  const version = number ? await getVersion(ctx.env.DB, row.id, number) : null;
  const manifest = dictOf(version?.manifest);
  const paper = resolvePaper(manifest.paper);
  const kind = holderClassOf(manifest, version ? styleOf({ ...version.passJson }) : undefined);
  const bound = Object.keys(dictOf(manifest.bindings)).join(' ');
  const slots = new Set((version?.assets ?? []).map((a) => a.slot as string));
  const has = new Set<PrintNeed>(q.has ?? []);
  if (dictOf(dictOf(manifest.scan).display).photo) has.add('photo');
  if (slots.has('logo')) has.add('logo');
  if (slots.has('strip') || slots.has('background')) has.add('art');
  if (/seat/i.test(bound)) has.add('seat');
  if (/balance/i.test(bound)) has.add('balance');
  if (manifest.stamps) has.add('stamps');
  if (paper.add) has.add('add');
  const blueprint = row.blueprint ? row.slug : row.sourceBlueprint?.replace(/^baked:/, '');
  return {
    ...rest,
    kind: q.kind ?? kind,
    size: q.size ?? paper.size,
    ...((q.blueprint ?? blueprint) ? { blueprint: q.blueprint ?? blueprint } : {}),
    has: [...has],
  };
}
