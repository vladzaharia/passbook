import type { JobOf } from '../../jobs/types.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { isPassHeld } from '../retention/holds.ts';
import { prepareReceipt, recordHead } from '../retention/receipt-service.ts';
import {
  claimLease,
  enterPhase,
  finishRequest,
  holdRequest,
  releaseLease,
  resumeRequest,
} from './erase-grants.ts';
import { erasePass, type Outcome, parseCounts, type Tally } from './erase-passes.ts';
import { expireExports } from './export.ts';
import {
  eraseRequest,
  phaseCounts,
  receiptGate,
  refsOf,
  sweepable,
  unfinishedPasses,
} from './repo-erase.ts';
import { runScrub } from './scrub.ts';

const PAGE = 25;
/** Passes one run takes; the rest goes to the next message. */
const PER_RUN = 100;
const SWEEP = 50;
/** The phase every pass reaches before the receipt. */
export const FINAL_PHASE = 'scrubbed';

/** Erases the passes of one approved request, then writes its receipt. Safe to run again at any point. */
export async function handleDataRequestErase(
  job: JobOf<'data_request.erase'>,
  ctx: ServiceContext,
): Promise<void> {
  await runErase(ctx, job.requestId, job.after);
}

/** Every few minutes: erasing requests that stopped early, and held ones whose holds are gone. */
export async function sweepErasures(ctx: ServiceContext): Promise<void> {
  if (new Date(ctx.clock.now()).getUTCMinutes() % 15 !== 0) return;
  for (const { id } of await sweepable(ctx.env.DB, SWEEP, ctx.clock.now()))
    await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: id });
  try {
    await expireExports(ctx);
  } catch (e) {
    ctx.log.error('data_request.export_expire_failed', { code: codeOf(e, 'DATA_REQUEST_EXPORT') });
  }
}

/** `after` is the pass ref a continued run starts past. */
export async function runErase(ctx: ServiceContext, requestId: string, after = ''): Promise<void> {
  const req = await eraseRequest(ctx.env.DB, requestId);
  if (!req) return;
  const lease = await claimLease(ctx, req.org_id, requestId);
  if (lease === null) return;
  try {
    await runLeased(ctx, requestId, after);
  } finally {
    await releaseLease(ctx, req.org_id, requestId, lease);
  }
}

async function runLeased(ctx: ServiceContext, requestId: string, after: string): Promise<void> {
  const db = ctx.env.DB;
  let req = await eraseRequest(db, requestId);
  if (!req) return;
  const orgId = req.org_id;
  if (req.state === 'on_hold') {
    const left = await unfinishedPasses(db, requestId, '', 1000);
    for (const row of left) if (row.pass_id && (await isPassHeld(ctx, orgId, row.pass_id))) return;
    if (!(await resumeRequest(ctx, orgId, requestId))) return;
    req = await eraseRequest(db, requestId);
    if (!req) return;
  }
  if (req.state !== 'erasing') return;
  if (req.phase === 'passes') {
    if (!(await erasePasses(ctx, req, after))) return;
    req = await eraseRequest(db, requestId);
    if (req?.state !== 'erasing') return;
  }
  if (req.phase === 'scrub') {
    if (!(await runScrub(ctx, req))) return;
    req = await eraseRequest(db, requestId);
    if (req?.state !== 'erasing') return;
  }
  if (req.phase === 'receipt') await writeReceipt(ctx, req);
}

const codeOf = (e: unknown, fallback = 'DATA_REQUEST_PASS'): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : fallback;
};

/** One pass; a throw is logged with a code and counts as waiting, so the passes after it still go. */
async function attempt(
  ctx: ServiceContext,
  req: NonNullable<Awaited<ReturnType<typeof eraseRequest>>>,
  row: Parameters<typeof erasePass>[2],
  keyset: string,
  tally: Tally,
): Promise<Outcome> {
  try {
    return await erasePass(ctx, req, row, keyset, tally);
  } catch (e) {
    ctx.log.error('data_request.pass_failed', {
      orgId: req.org_id,
      requestId: req.id,
      code: codeOf(e),
    });
    return 'waiting';
  }
}

/**
 * True when every pass reached the final phase. A hold parks the request, but only once every other pass
 * was tried; a wait leaves it to the sweep. A long list continues from where this run stopped.
 */
async function erasePasses(
  ctx: ServiceContext,
  req: NonNullable<Awaited<ReturnType<typeof eraseRequest>>>,
  after: string,
): Promise<boolean> {
  const db = ctx.env.DB;
  const keyset = await requireCredentialRefKeyset(db, ctx.env);
  const tally: Tally = { raw: req.erased_counts };
  let cursor = after;
  let taken = 0;
  let held = 0;
  let end = false;
  while (!end && taken < PER_RUN) {
    const rows = await unfinishedPasses(db, req.id, cursor, PAGE);
    if (rows.length === 0) end = true;
    for (const row of rows) {
      if ((await attempt(ctx, req, row, keyset, tally)) === 'held') held++;
      cursor = row.pass_ref;
      taken++;
    }
  }
  if (!end) {
    await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: req.id, after: cursor });
    return false;
  }
  if (held > 0) {
    await holdRequest(ctx, req.org_id, req.id, { held });
    return false;
  }
  if ((await phaseCounts(db, req.id)).unfinished > 0) return false;
  await enterPhase(ctx, req.org_id, req.id, 'passes', 'scrub');
  return true;
}

async function writeReceipt(
  ctx: ServiceContext,
  req: NonNullable<Awaited<ReturnType<typeof eraseRequest>>>,
): Promise<void> {
  const db = ctx.env.DB;
  const refs = await refsOf(db, req.id);
  const prepared = await prepareReceipt(
    ctx,
    {
      orgId: req.org_id,
      cls: 'erasure',
      kind: 'erasure',
      deleted: refs.length,
      anonymised: 0,
      requestId: req.id,
      refsDigest: await sha256Hex(refs.join('\n')),
    },
    receiptGate(req.id, FINAL_PHASE),
  );
  const counts = { ...parseCounts(req.erased_counts), passes: refs.length };
  const done = await finishRequest(
    ctx,
    req.org_id,
    req.id,
    prepared.stmt,
    JSON.stringify(counts),
    counts,
  );
  if (done) await recordHead(ctx, prepared.receipt);
}
