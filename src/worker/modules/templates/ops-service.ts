import type { z } from 'zod';
import type { ApplyOpsResponse, ApplyOpsSchema, Json } from '../../../shared/contracts/index.ts';
import { applyOp } from '../../../shared/designer-ops/apply.ts';
import type { DesignDoc, DraftAsset } from '../../../shared/designer-ops/doc.ts';
import { OpSchema } from '../../../shared/designer-ops/schema.ts';
import type { Op } from '../../../shared/designer-ops/types.ts';
import { docOfVersion, versionBody } from '../../../shared/designer-ops/version-doc.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { FieldIssue } from '../../platform/errors.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeTemplateWrite } from './access.ts';
import { getVersion, latestVersionName } from './repo.ts';
import { loadTemplate } from './service.ts';
import { saveVersion } from './versions.ts';

type Body = z.infer<typeof ApplyOpsSchema>;
type Raw = Record<string, unknown>;

const isRef = (v: unknown): v is { name: string } =>
  typeof v === 'object' &&
  v !== null &&
  Object.keys(v).length === 1 &&
  typeof (v as { name?: unknown }).name === 'string';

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
    case 'image':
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
export function parseOps(raw: readonly Raw[], assets: readonly DraftAsset[]): Op[] {
  const issues: FieldIssue[] = [];
  const ops: Op[] = [];
  raw.forEach((candidate, index) => {
    const before = issues.length;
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

function applyAll(doc: DesignDoc, ops: readonly Op[]): DesignDoc {
  let next = doc;
  ops.forEach((op, index) => {
    try {
      next = applyOp(next, op);
    } catch {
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
  const latest = await latestVersionName(ctx.env.DB, id);
  if (latest !== body.baseVersion)
    throw new ConflictError(
      'The template has a newer version. Reload it and apply the ops again.',
      'TEMPLATE_BASE_STALE',
    );
  const base = await getVersion(ctx.env.DB, id, body.baseVersion);
  if (!base) throw new NotFoundError('Template version not found.', 'TEMPLATE_VERSION_NOT_FOUND');
  const doc = docOfVersion(base);
  const next = applyAll(doc, parseOps(body.ops, doc.assets));
  const draft = versionBody(next, { dryRun });
  return saveVersion(ctx, auth, id, {
    ...draft,
    manifest: draft.manifest as Record<string, Json>,
    dryRun,
    parentVersion: body.baseVersion,
  });
}
