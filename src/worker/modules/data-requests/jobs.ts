import type { JobOf } from '../../jobs/types.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { isPassHeld } from '../retention/holds.ts';
import { prepareReceipt, recordHead } from '../retention/receipt-service.ts';
import { enterReceipt, finishRequest, holdRequest, resumeRequest } from './erase-grants.ts';
import { erasePass, parseCounts, type Tally } from './erase-passes.ts';
import {
  eraseRequest,
  phaseCounts,
  receiptGate,
  refsOf,
  sweepable,
  unfinishedPasses,
} from './repo-erase.ts';

const PAGE = 25;
/** Passes one run takes; the rest goes to the next message. */
const PER_RUN = 100;
const SWEEP = 50;
/** The phase every pass reaches before the receipt: `scrubbed` once the scrub phase exists. */
export const FINAL_PHASE = 'deleted';

/** Erases the passes of one approved request, then writes its receipt. Safe to run again at any point. */
export async function handleDataRequestErase(
  job: JobOf<'data_request.erase'>,
  ctx: ServiceContext,
): Promise<void> {
  await runErase(ctx, job.requestId);
}

/** Every few minutes: erasing requests that stopped early, and held ones whose holds are gone. */
export async function sweepErasures(ctx: ServiceContext): Promise<void> {
  if (new Date(ctx.clock.now()).getUTCMinutes() % 15 !== 0) return;
  for (const { id } of await sweepable(ctx.env.DB, SWEEP))
    await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: id });
}

export async function runErase(ctx: ServiceContext, requestId: string): Promise<void> {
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
  if (req.phase === 'passes' || req.phase === null) {
    if (!(await erasePasses(ctx, req))) return;
    req = await eraseRequest(db, requestId);
    if (req?.state !== 'erasing') return;
  }
  if (req.phase === 'receipt') await writeReceipt(ctx, req);
}

/** True when every pass reached the final phase. A hold parks the request; a wait leaves it to the sweep. */
async function erasePasses(
  ctx: ServiceContext,
  req: NonNullable<Awaited<ReturnType<typeof eraseRequest>>>,
): Promise<boolean> {
  const db = ctx.env.DB;
  const keyset = await requireCredentialRefKeyset(db, ctx.env);
  const tally: Tally = { raw: req.erased_counts };
  let after = '';
  let taken = 0;
  let held = 0;
  let more = false;
  for (;;) {
    const rows = await unfinishedPasses(db, req.id, after, PAGE);
    if (rows.length === 0) break;
    for (const row of rows) {
      if ((await erasePass(ctx, req, row, keyset, tally)) === 'held') held++;
      after = row.pass_ref;
      taken++;
    }
    if (taken >= PER_RUN) {
      more = true;
      break;
    }
  }
  if (held > 0) {
    await holdRequest(ctx, req.org_id, req.id, { held });
    return false;
  }
  const counts = await phaseCounts(db, req.id);
  if (counts.unfinished > 0) {
    if (more) await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: req.id });
    return false;
  }
  await enterReceipt(ctx, req.org_id, req.id);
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
