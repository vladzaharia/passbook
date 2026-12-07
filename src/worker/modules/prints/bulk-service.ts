import { resolvePaper } from '../../../passkit/template/paper.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  BulkPrintStarted,
  BulkPrintStatus,
  PrintFace,
} from '../../../shared/contracts/prints.ts';
import { printLabel } from '../../../shared/copy/print-stock.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { AuditEntry } from '../audit/types.ts';
import { progressOf } from '../operations/progress.ts';
import { failStarted, tryStartOrgOperation } from '../operations/start-org.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import type { Pass } from '../passes/repo-map.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import type { ScopeArg } from '../passes/scope.ts';
import { getTemplate } from '../templates/repo.ts';
import { readBulkStatus, readOwnBulk, writeBulkStatus } from './bulk-status.ts';
import { currentPrintKeyVersion } from './codes.ts';
import { bulkMarkerKey, bulkPartKey } from './pdf-store.ts';
import { activePrint, manifestOf } from './repo.ts';
import { adminWriter } from './repo-write.ts';
import { ADMIN_PRINTS_PER_HOUR, mintPrint } from './service.ts';

/** Who asks: the signed-in user of an org in one mode, with the authority the route proved. */
export interface BulkCaller {
  authority: TenantPassWrite;
  userId: string;
  mode: Mode;
  actor: { type: AuditEntry['actorType']; id: string | null };
}

/**
 * Prints the selection's missing prints, records the job (who, mode, passes) beside its future PDF,
 * marks each pass so a void or purge can find the PDF, queues the render and audits. A pass of
 * another org or a missing id is "not found" for the whole selection.
 */
export async function startBulkPrint(
  ctx: ServiceContext,
  caller: BulkCaller,
  scope: ScopeArg,
  ids: string[],
  face: PrintFace = 'all',
  oldKey = false,
): Promise<BulkPrintStarted> {
  const { authority } = caller;
  const unique = [...new Set(ids)];
  const rows = await Promise.all(unique.map((id) => getPass(ctx.env.DB, id, scope)));
  const passes = rows.filter((p): p is Pass => p !== null);
  if (passes.length !== unique.length)
    throw new NotFoundError('Some passes were not found.', 'PASS_NOT_FOUND');
  const writer = adminWriter(authority, caller.actor);
  const printer = { writer, limit: ADMIN_PRINTS_PER_HOUR };
  const printed: string[] = [];
  const skipped: BulkPrintStarted['skipped'] = [];
  for (const pass of passes) {
    if (pass.mode !== caller.mode) {
      skipped.push({ id: pass.id, code: 'MODE_MISMATCH' });
      continue;
    }
    try {
      if (oldKey) {
        // Key rotation: only a print under an older version is re-minted; the rest stay as they are.
        const active = await activePrint(ctx.env.DB, pass.orgId, pass.id);
        if (!active || active.codeKeyVersion >= currentPrintKeyVersion(ctx.env)) {
          skipped.push({ id: pass.id, code: 'PRINT_CURRENT' });
          continue;
        }
      }
      await mintPrint(ctx, printer, pass, oldKey);
      printed.push(pass.id);
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      const reason =
        error.code === 'PRINTING_OFF'
          ? `${await stockWord(ctx, pass)} is off for ${(await getTemplate(ctx.env.DB, pass.templateId))?.name ?? 'this template'}`
          : error.message;
      skipped.push({ id: pass.id, code: error.code, reason });
    }
  }
  if (printed.length === 0) return { jobId: '', count: 0, skipped, operationId: null };
  const orgId = authority.orgId;
  const jobId = ctx.ids.token(16);
  await Promise.all(printed.map((id) => ctx.env.BUCKET.put(bulkMarkerKey(orgId, id, jobId), '')));
  await writeBulkStatus(ctx.env.BUCKET, orgId, jobId, {
    state: 'pending',
    count: printed.length,
    skipped: 0,
    lossy: false,
    parts: [],
    face,
    at: ctx.clock.now(),
    userId: caller.userId,
    mode: caller.mode,
    passIds: printed,
  });
  const op = await tryStartOrgOperation(
    ctx,
    {
      type:
        caller.actor.type === 'user' || caller.actor.type === 'api_key'
          ? caller.actor.type
          : 'system',
      id: caller.actor.id,
    },
    { kind: 'prints.bulk', orgId, mode: caller.mode, target: { type: 'print-job', id: jobId } },
  );
  if (op) {
    const pages = progressOf(ctx, op.id, op.attempt).step('pages');
    pages.total(printed.length);
    await pages.count(0);
  }
  try {
    await ctx.env.JOBS.send({
      kind: 'prints.bulk',
      orgId,
      jobId,
      passIds: printed,
      face,
      ...(op ? { operationId: op.id, attempt: op.attempt } : {}),
    });
  } catch (error) {
    if (op) await failStarted(ctx, op, error);
    throw error;
  }
  await recordAudit(ctx, {
    orgId,
    actorType: caller.actor.type,
    actorId: caller.actor.id,
    action: 'pass.print_bulk',
    targetType: 'org',
    targetId: orgId,
    detail: { count: printed.length, skipped: skipped.length },
  });
  return { jobId, count: printed.length, skipped, operationId: op?.id ?? null };
}

type Who = { orgId: string; userId: string; mode: Mode; seeAll?: boolean };

/** The job's state for the user who started it, in its org and mode; anyone else gets "not found". */
export async function bulkPrintStatus(
  ctx: ServiceContext,
  who: Who,
  jobId: string,
): Promise<BulkPrintStatus> {
  const status = await readBulkStatus(ctx.env.BUCKET, who, jobId, ctx.clock.now());
  if (!status) throw new NotFoundError('Print job not found.', 'PRINT_JOB_NOT_FOUND');
  return status;
}

/**
 * The finished job as a PDF, under the same rule as the status: one part, or every part in order when
 * none is asked for. `reverse` turns the tickets of each part last to first.
 */
export async function bulkPrintPdf(
  ctx: ServiceContext,
  who: Who,
  jobId: string,
  pick: { part?: number | undefined; order: 'same' | 'reverse' },
): Promise<Uint8Array | ReadableStream> {
  const stored = await readOwnBulk(ctx.env.BUCKET, who, jobId, ctx.clock.now());
  const all = stored?.state === 'ready' ? (stored.parts ?? []) : [];
  const wanted = pick.part === undefined ? all : all.filter((p) => p.part === pick.part);
  const objects = await Promise.all(
    wanted.map((p) => ctx.env.BUCKET.get(bulkPartKey(who.orgId, jobId, p.part))),
  );
  const [first] = wanted;
  const [object] = objects;
  if (!first || objects.some((o) => !o)) {
    throw new NotFoundError('Print job not found.', 'PRINT_JOB_NOT_FOUND');
  }
  if (wanted.length === 1 && object) {
    if (pick.order === 'same') return object.body;
    return (await import('./bulk-render.ts')).reverseTickets(
      new Uint8Array(await object.arrayBuffer()),
      first.perTicket,
    );
  }
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const [i, o] of objects.entries()) {
    let bytes: Uint8Array = new Uint8Array(await (o as R2ObjectBody).arrayBuffer());
    const perTicket = wanted[i]?.perTicket ?? [];
    if (pick.order === 'reverse')
      bytes = await (await import('./bulk-render.ts')).reverseTickets(bytes, perTicket);
    const src = await PDFDocument.load(bytes, { updateMetadata: false });
    for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
  }
  return doc.save();
}

/** Card or Paper, by the size the pass's template prints at. */
async function stockWord(ctx: ServiceContext, pass: Pass): Promise<string> {
  const manifest = await manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion);
  return printLabel(resolvePaper(manifest?.paper).size);
}
