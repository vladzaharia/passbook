import { chunk } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { eraseAccessRequests } from '../access-requests/retention.ts';
import { recipientKey } from '../delivery/recipient-key.ts';
import { suppressHolder } from '../holders/repo-suppressions.ts';
import { deleteObjects } from '../passes/repo-ops-retention.ts';
import { enterPhase, markPass } from './erase-grants.ts';
import { parseCounts } from './erase-passes.ts';
import { dropExports } from './export.ts';
import { type RequestRow, subjectExports } from './repo.ts';
import { eraseRequest } from './repo-erase.ts';
import {
  accountEmails,
  changed,
  deleteCounters,
  deletedPasses,
  deleteMatching,
  erasedIds,
  needleChunks,
  passStatements,
  recoveryKeys,
  type ScrubPassRow,
} from './repo-scrub.ts';
import {
  findBundles,
  findCaptureRequests,
  findCaptures,
  findForwards,
  findItems,
  findOutbox,
  importEmails,
} from './repo-scrub-find.ts';
import {
  deleteItems,
  deleteRows,
  scrubBundles,
  scrubImportEmails,
  scrubOutbox,
  scrubPassGuarded,
} from './repo-scrub-grants.ts';
import { subjectKeyOf } from './service.ts';

const PAGE = 25;
/** Passes one run scrubs; the rest goes to the next message. */
const PER_RUN = 100;
/** Rounds of a table that has more matches than one page. */
const ROUNDS = 20;

interface Step {
  rows: number;
  /** A trigger holds some matching rows back; they go on a later run. */
  waiting: boolean;
}

/** One deleted pass: its files and its rows outside the cascade. Idempotent: a rerun finds nothing left. */
async function scrubPass(
  ctx: ServiceContext,
  req: RequestRow,
  row: ScrubPassRow,
  tally: { raw: string | null },
): Promise<void> {
  const id = row.scrub_id ?? row.pass_id;
  let rows = 0;
  if (id) {
    const keys = await recoveryKeys(ctx.env.DB, req.org_id, id);
    if (keys.length > 0) await deleteObjects(ctx.env.BUCKET, keys);
    rows += await changed(ctx.env.DB, passStatements(ctx.env.DB, req.org_id, id));
    rows += await scrubPassGuarded(ctx, req.org_id, req.id, id);
  }
  const counts = parseCounts(tally.raw);
  const next = JSON.stringify({ ...counts, scrubbedRows: counts.scrubbedRows + rows });
  const ok = await markPass(ctx, req.org_id, req.id, row.pass_ref, 'deleted', 'scrubbed', {
    counts: { from: tally.raw, to: next },
  });
  tally.raw = ok ? next : ((await eraseRequest(ctx.env.DB, req.id))?.erased_counts ?? tally.raw);
}

/** Runs a step until its finder is empty, a page at a time; a round that changes nothing leaves the rest waiting. */
async function drain<T>(
  find: () => Promise<{ locked: number; rows: T[] }>,
  act: (rows: T[]) => Promise<number>,
): Promise<Step> {
  let rows = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const found = await find();
    if (found.rows.length === 0) return { rows, waiting: found.locked > 0 };
    const n = await act(found.rows);
    rows += n;
    if (n === 0) return { rows, waiting: true };
  }
  return { rows, waiting: true };
}

/** The person's rows that are not tied to one pass, in this org. */
async function scrubSubject(ctx: ServiceContext, req: RequestRow): Promise<Step> {
  const db = ctx.env.DB;
  const org = req.org_id;
  const contact = req.contact_email?.trim().toLowerCase() ?? null;
  const emails = [
    ...new Set([...(contact ? [contact] : []), ...(await accountEmails(db, req.user_id))]),
  ];
  for (const e of emails) await suppressHolder(ctx, org, e, req.id);
  const ids = await erasedIds(db, req.id);
  const steps: Step[] = [];
  const add = (s: Step) => steps.push(s);
  if (emails.length > 0) {
    for (const part of chunk(emails, 30)) {
      add(
        await drain(
          () => findCaptures(db, org, part),
          (rows: string[]) => deleteRows(ctx, org, req.id, 'captured_emails', rows),
        ),
      );
      add(
        await drain(
          () => findForwards(db, org, part),
          (rows: string[]) => deleteRows(ctx, org, req.id, 'sandbox_forwards', rows),
        ),
      );
      add(
        await drain(
          () => findBundles(db, org, part),
          (rows: { id: string; empty: number }[]) =>
            scrubBundles(
              ctx,
              org,
              req.id,
              rows.filter((r) => r.empty).map((r) => r.id),
              rows.filter((r) => !r.empty).map((r) => r.id),
            ),
        ),
      );
      add({
        rows: await scrubImportEmails(ctx, org, req.id, await importEmails(db, org, part)),
        waiting: false,
      });
    }
    add({
      rows: await deleteCounters(
        db,
        org,
        await Promise.all(emails.map((e) => recipientKey(ctx.env, e))),
      ),
      waiting: false,
    });
    const subjects = await Promise.all(
      emails.map((e) => subjectKeyOf(ctx.env, `${org}|email:${e}`)),
    );
    add({
      rows: await dropExports(
        ctx,
        await subjectExports(
          db,
          org,
          [...subjects, ...(req.user_id === null && req.subject_key ? [req.subject_key] : [])],
          req.user_id,
        ),
      ),
      waiting: false,
    });
  }
  // Only a person's own erasure reaches platform rows; an org's holder erasure must not delete by naming an address.
  if (req.user_id !== null) {
    add({
      rows: await eraseAccessRequests(ctx, await accountEmails(db, req.user_id)),
      waiting: false,
    });
  }
  // Addresses also sit URL- or form-encoded (`a%40b.com`) in logged queries and bodies.
  const needles = [
    ...emails,
    ...emails.map((e) => encodeURIComponent(e).toLowerCase()),
    ...ids.map((i) => i.toLowerCase()),
  ];
  for (const part of needleChunks(needles)) {
    add(
      await drain(
        async () => {
          return { rows: await findOutbox(db, org, part, ctx.clock.now()), locked: 0 };
        },
        (rows: { id: string; state: string }[]) => scrubOutbox(ctx, org, req.id, rows),
      ),
    );
    add(
      await drain(
        async () => ({ rows: await findCaptureRequests(db, org, part), locked: 0 }),
        (rows: string[]) => deleteRows(ctx, org, req.id, 'webhook_captures', rows),
      ),
    );
  }
  for (const part of chunk(ids, 30))
    add(
      await drain(
        () => findItems(db, org, part),
        (rows: { retention_id: string; ordinal: number }[]) => deleteItems(ctx, org, req.id, rows),
      ),
    );
  add({
    rows: await deleteMatching(
      db,
      'request_log',
      org,
      ['query', 'path', 'request_body', 'response_body', 'headers'],
      needles,
    ),
    waiting: false,
  });
  add({
    rows: await deleteMatching(db, 'idempotent_requests', org, ['body'], needles),
    waiting: false,
  });
  return { rows: steps.reduce((n, s) => n + s.rows, 0), waiting: steps.some((s) => s.waiting) };
}

/**
 * The scrub phase: the rows each deleted pass left behind, then the person's rows outside any pass. True when
 * the request moved on to its receipt; false when passes failed, a trigger holds rows back, or the run continues.
 */
export async function runScrub(ctx: ServiceContext, req: RequestRow): Promise<boolean> {
  const db = ctx.env.DB;
  const tally = { raw: req.erased_counts };
  let cursor = '';
  let taken = 0;
  let failed = 0;
  let end = false;
  while (!end && taken < PER_RUN) {
    const rows = await deletedPasses(db, req.id, cursor, PAGE);
    if (rows.length === 0) end = true;
    for (const row of rows) {
      try {
        await scrubPass(ctx, req, row, tally);
      } catch (e) {
        failed++;
        ctx.log.error('data_request.scrub_failed', {
          orgId: req.org_id,
          requestId: req.id,
          code:
            (e as { code?: unknown } | null)?.code === 'DATA_REQUEST_STALE'
              ? 'DATA_REQUEST_STALE'
              : 'DATA_REQUEST_SCRUB',
        });
      }
      cursor = row.pass_ref;
      taken++;
    }
  }
  if (!end) {
    if (failed === 0)
      await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: req.id, after: '' });
    return false;
  }
  if (failed > 0) return false;
  const fresh = await eraseRequest(db, req.id);
  if (fresh?.state !== 'erasing') return false;
  const subject = await scrubSubject(ctx, fresh);
  if (subject.waiting) {
    ctx.log.warn('data_request.scrub_waiting', {
      orgId: req.org_id,
      requestId: req.id,
      code: 'DATA_REQUEST_LOCKED',
    });
    return false;
  }
  const counts = parseCounts(fresh.erased_counts);
  const next = JSON.stringify({ ...counts, scrubbedRows: counts.scrubbedRows + subject.rows });
  await enterPhase(ctx, req.org_id, req.id, 'scrub', 'receipt', next);
  return true;
}
