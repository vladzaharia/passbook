import type { z } from 'zod';
import { paperBindScope } from '../../../passkit/print/blocks/bind.ts';
import type { ApplyOpsResponse, ApplyOpsSchema, Json } from '../../../shared/contracts/index.ts';
import { applyOpWith } from '../../../shared/designer-ops/apply.ts';
import { BlockOpError } from '../../../shared/designer-ops/apply-paper-blocks.ts';
import { type DesignDoc, type DraftAsset, styleOf } from '../../../shared/designer-ops/doc.ts';
import { assetName, toBase64 } from '../../../shared/designer-ops/images.ts';
import { OpSchema } from '../../../shared/designer-ops/schema.ts';
import type { Op } from '../../../shared/designer-ops/types.ts';
import { docOfVersion, versionBody } from '../../../shared/designer-ops/version-doc.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import type { FieldIssue } from '../../platform/errors.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getDesign } from '../print-designs/catalogue.ts';
import { authorizeTemplateWrite } from './access.ts';
import { switchContext } from './ops-paper-blocks.ts';
import { pruneForDesign } from './ops-paper-prune.ts';
import { staleBase } from './persist.ts';
import { createTemplateRegistry } from './registry.ts';
import { getVersion } from './repo.ts';
import { loadTemplate } from './service.ts';
import { enforceTemplateBudget } from './upload-budget.ts';
import { saveVersion } from './versions.ts';

type Body = z.infer<typeof ApplyOpsSchema>;
type Raw = Record<string, unknown>;

const isRef = (v: unknown): v is { name: string } =>
  typeof v === 'object' &&
  v !== null &&
  Object.keys(v).length === 1 &&
  typeof (v as { name?: unknown }).name === 'string';

/** The names the ops point at with `{ name }`. */
function refNames(raw: readonly Raw[]): Set<string> {
  const names = new Set<string>();
  const add = (v: unknown) => {
    if (isRef(v)) names.add(v.name);
  };
  for (const op of raw) {
    add(op.asset);
    if (typeof op.art === 'object' && op.art !== null) Object.values(op.art).forEach(add);
  }
  return names;
}

/**
 * The template's files with their bytes for every name an op uses. A reused file is placed under
 * a new name or slot, so it travels as an upload; a `{ name, sha1 }` entry could not be renamed.
 */
export async function withBytes(
  ctx: ServiceContext,
  id: string,
  version: string,
  assets: readonly DraftAsset[],
  raw: readonly Raw[],
): Promise<DraftAsset[]> {
  const names = refNames(raw);
  if (names.size === 0) return [...assets];
  const registry = createTemplateRegistry(ctx.env, { ctx });
  const template = await registry.resolve(id, version);
  return Promise.all(
    assets.map(async (a) => {
      if (!names.has(a.name)) return a;
      const bytes = new Uint8Array(
        await new Response(await registry.openAsset(template, a.name)).arrayBuffer(),
      );
      return { ...a, sha1: undefined, upload: toBase64(bytes) };
    }),
  );
}

const isDraft = (v: unknown): v is DraftAsset =>
  typeof v === 'object' && v !== null && 'scale' in v && 'slot' in v;

/** Swaps `{ name }` for the template's file of that name; the full schema then sees a `DraftAsset`. */
function resolveRefs(
  op: Raw,
  index: number,
  assets: readonly DraftAsset[],
  issues: FieldIssue[],
): Raw {
  const find = (ref: unknown, path: string): unknown => {
    if (!isRef(ref)) return ref;
    const hit = assets.find((a) => a.name === ref.name);
    if (hit) return { ...hit };
    issues.push({
      path: `ops.${index}.${path}`,
      message: `${ref.name} is not a file of this template. Upload it first.`,
      code: 'ASSET_UNKNOWN',
    });
    return ref;
  };
  switch (op.op) {
    case 'image': {
      if (!('asset' in op)) return op;
      const asset = find(op.asset, 'asset');
      return isRef(op.asset) && typeof op.slot === 'string' && isDraft(asset)
        ? { ...op, asset: { ...asset, slot: op.slot, name: assetName(op.slot, asset.scale) } }
        : { ...op, asset };
    }
    case 'stamps-art':
    case 'wallets-image':
      return 'asset' in op ? { ...op, asset: find(op.asset, 'asset') } : op;
    case 'stamps-add': {
      const art = op.art;
      if (typeof art !== 'object' || art === null) return op;
      return {
        ...op,
        art: Object.fromEntries(
          Object.entries(art).map(([slot, ref]) => [slot, find(ref, `art.${slot}`)]),
        ),
      };
    }
    default:
      return op;
  }
}

/** Every op is checked against the full schema before any is applied; failures name the op index. */
export function parseOps(
  raw: readonly Raw[],
  assets: readonly DraftAsset[],
  /** A narrower schema every op must also pass as written (before `{name}` images resolve): the assistant's. */
  allowed?: { safeParse(input: unknown): { success: boolean } },
): Op[] {
  const issues: FieldIssue[] = [];
  const ops: Op[] = [];
  raw.forEach((candidate, index) => {
    const before = issues.length;
    if (allowed && !allowed.safeParse(candidate).success) {
      issues.push({
        path: `ops.${index}`,
        message: 'This op is not available to the assistant.',
        code: 'OP_INVALID',
      });
      return;
    }
    const parsed = OpSchema.safeParse(resolveRefs(candidate, index, assets, issues));
    if (parsed.success) ops.push(parsed.data as Op);
    else if (issues.length === before)
      for (const issue of parsed.error.issues)
        issues.push({
          path: ['ops', index, ...issue.path].join('.'),
          message: issue.message,
          code: 'OP_INVALID',
        });
  });
  if (issues.length > 0) throw new ValidationError('Some ops are invalid.', issues, 'OPS_INVALID');
  return ops;
}

type OpCtx = NonNullable<Parameters<typeof applyOpWith>[2]>;

/**
 * The print design the paper names, for the block ops: the baseline blocks and the face of each
 * region and what each takes (kinds, cap), as `GET /print-designs/{id}` gives the designer. A block op on a paper with no resolvable
 * design fails; it never saves a region without its baseline.
 */
function designContext(doc: DesignDoc): OpCtx {
  const paper = doc.manifest.paper as
    | { design?: unknown; size?: unknown; faces?: unknown }
    | undefined;
  if (typeof paper?.design !== 'string' || typeof paper.size !== 'string')
    throw new ValidationError(
      'Block ops need a print design.',
      [
        {
          path: 'paper.design',
          message: 'Pick a print design first.',
          code: 'PRINT_DESIGN_REQUIRED',
        },
      ],
      'PRINT_DESIGN_REQUIRED',
    );
  // Throws NotFoundError (PRINT_DESIGN_NOT_FOUND) for an unknown design.
  const bind = paperBindScope(doc.manifest.paper, doc.passJson);
  const faces = paper.faces === 'front' || paper.faces === 'both' ? paper.faces : undefined;
  const d = getDesign(
    paper.design,
    paper.size as Parameters<typeof getDesign>[1],
    undefined,
    bind,
    faces,
  );
  return { baselines: d.baseline, faces: d.regionFaces, rules: d.regionRules };
}

export function applyAll(
  doc: DesignDoc,
  ops: readonly Op[],
  log?: ServiceContext['log'],
): DesignDoc {
  let next = doc;
  ops.forEach((op, index) => {
    const before = next;
    const context =
      op.op.startsWith('paper-block-') || op.op === 'paper-region-reset'
        ? designContext(next)
        : undefined;
    try {
      next = applyOpWith(
        next,
        op,
        op.op === 'paper' ? switchContext(before, applyOpWith(before, op)) : context,
      );
      if (op.op === 'paper') next = pruneForDesign(before, next);
    } catch (error) {
      if (error instanceof BlockOpError) {
        log?.warn('templates.ops_failed', { code: error.code, op: op.op, index });
        throw new ValidationError(
          error.message,
          [{ path: `ops.${index}`, message: error.message, code: error.code }],
          error.code,
        );
      }
      log?.warn('templates.ops_failed', { code: 'OPS_FAILED', op: op.op, index, error });
      throw new ValidationError(
        `Op ${index} could not be applied.`,
        [
          {
            path: `ops.${index}`,
            message: `${op.op} does not fit this template.`,
            code: 'OP_FAILED',
          },
        ],
        'OPS_FAILED',
      );
    }
  });
  return next;
}

/**
 * The API form of the designer's edits: applies `body.ops` to the newest version with the
 * designer's own appliers, then saves the result through save version (same gates), or with
 * `dryRun` only validates and builds it.
 */
export async function applyTemplateOps(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  id: string,
  body: Body,
  dryRun: boolean,
): Promise<ApplyOpsResponse> {
  const row = await loadTemplate(ctx, auth, id);
  await authorizeTemplateWrite(ctx, auth, row.orgId, 'templates:author');
  // Same order as save version: auth, budget, then the baked and archived checks.
  await enforceTemplateBudget(ctx, auth, row.orgId);
  // Before the head check: a synced baked row has no head, and an archived one is not editable.
  if (row.origin === 'baked')
    throw new ForbiddenError(
      'Baked templates cannot be changed. Clone it first.',
      'TEMPLATE_BAKED',
    );
  if (row.status !== 'active')
    throw new ConflictError('Archived templates cannot be changed.', 'TEMPLATE_ARCHIVED');
  const base = await getVersion(ctx.env.DB, id, body.baseVersion);
  if (!base) throw new NotFoundError('Template version not found.', 'TEMPLATE_VERSION_NOT_FOUND');
  if (row.headVersion !== body.baseVersion) throw staleBase(row.headVersion);
  const doc = docOfVersion(base);
  const assets = await withBytes(ctx, id, body.baseVersion, doc.assets, body.ops);
  const next = applyAll(doc, parseOps(body.ops, assets), ctx.log);
  const style = styleOf(next.passJson, next.target);
  if (row.orgId && style !== styleOf(doc.passJson, doc.target))
    await requireEntitled(ctx, row.orgId, 'templates.stylesBlocked', style);
  const draft = versionBody(next, { dryRun });
  // Check and save are one batch: the version insert fails when a newer version exists.
  return saveVersion(
    ctx,
    auth,
    id,
    {
      ...draft,
      manifest: draft.manifest as Record<string, Json>,
      dryRun,
      parentVersion: body.baseVersion,
    },
    undefined,
    body.baseVersion,
    true,
  );
}
