import type { PassJson } from '../../../passkit/types.ts';
import type { Grant } from '../../platform/authority.ts';
import { AppError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { sweepEnrollments } from '../nfc/enrollment-retention.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { credentialTombstoneRef } from '../passes/credential-tombstones.ts';
import { primaryBarcodeMessage } from '../passes/scan-code.ts';
import { codeHashOfColumn, SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { mintScanCode } from '../passes/scan-code-seal.ts';
import { isQuadCollision, planPassQuad } from '../quad-codes/service.ts';
import { purgeTestScans } from '../retention/seal-purge.ts';
import { sweepClass } from '../retention/sweep.ts';
import { readSystemValue } from '../settings/repo.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { lookupHashOf } from './codes.ts';
import { scanCredentialKeys } from './credential-input.ts';
import { scanEpochOrgs, syncScanEpochs } from './jobs-epochs.ts';
import { dailyPinDigest } from './pin-digest.ts';
import { RACE_BACKFILL_MARKER } from './race-tags.ts';
import { recoverScans } from './recover.ts';
import {
  type BackfillKeys,
  type BackfillRow,
  backfillBlockedByTransfer,
  backfillCandidates,
  backfillGrant,
  commitBackfill,
  completeBackfill,
  FRESH_STATE,
  parseBackfillState,
  saveBackfillState,
} from './repo-lookup-backfill.ts';
import { deleteOverridesBefore } from './repo-override.ts';
import { deleteHelpBefore, deleteNotesBefore, pendingScans } from './repo-scans.ts';

const DAY = 86_400_000;
/** Spent and lapsed overrides are kept this long for the approver's receipt and "Not me", then deleted. */
const OVERRIDE_KEEP_DAYS = 30;
const RECONCILE_AFTER_MS = 60_000;
const RECONCILE_BATCH = 100;
const BACKFILL_BATCH = 200;
export const BACKFILL_DONE = 'scan.backfillDone';
const BACKFILL_STATE = 'scan.backfillCursor';
const BACKFILL_MAX_SWEEPS = 5;

/** Minute: settles pending scans older than 60 s (SA 9.3), 100 rows a run. */
export async function reconcileScans(ctx: ServiceContext): Promise<void> {
  const rows = await pendingScans(
    ctx.env.DB,
    ctx.clock.now() - RECONCILE_AFTER_MS,
    RECONCILE_BATCH,
  );
  if (rows.length === 0) return;
  const { finished, failed } = await recoverScans(ctx, rows);
  ctx.log.info('scan.reconcile', { finished, failed });
}

/**
 * Minute: fills `scan_code`, `barcode_hash` and `lookup_hash` on passes that predate them, 200 a
 * run, walking the passes by id. A row that cannot be filled is logged and passed over, so it never
 * starves the rows behind it. Stops for good once a sweep from the start finds nothing to write
 * and nothing failed (system setting `scan.backfillDone`).
 */
export async function backfillScanLookups(ctx: ServiceContext): Promise<void> {
  // Capture the effective KEK set before the first await and use it for the whole batch.
  const credentialEnv = { ...ctx.env };
  const db = credentialEnv.DB;
  if ((await readSystemValue(db, BACKFILL_DONE, `${RACE_BACKFILL_MARKER} `)) === true) return;
  const keyset = await ensureCredentialRefKeyset(db, credentialEnv);
  let state = parseBackfillState(await readSystemValue(db, BACKFILL_STATE));
  let rows = await backfillCandidates(db, state.after, BACKFILL_BATCH);
  if (rows.length === 0 && state.after !== null) {
    // The sweep reached the end. Writes or failures mean rows may have been missed: sweep again.
    if ((state.wrote > 0 || state.failed > 0) && state.sweeps < BACKFILL_MAX_SWEEPS) {
      state = { after: null, wrote: 0, failed: 0, sweeps: state.sweeps + 1 };
      rows = await backfillCandidates(db, null, BACKFILL_BATCH);
    } else if (state.failed > 0)
      ctx.log.warn('scan.backfill_unfinished', {
        code: 'SCAN_BACKFILL_UNFINISHED',
        sweeps: state.sweeps,
      });
  }
  if (rows.length === 0) {
    if (await backfillBlockedByTransfer(db)) {
      ctx.log.info('scan.backfill_waiting', { code: 'SCAN_BACKFILL_TRANSFER_PENDING' });
      await saveBackfillState(ctx, BACKFILL_STATE, FRESH_STATE);
      return;
    }
    if (await completeBackfill(ctx, BACKFILL_DONE, BACKFILL_STATE))
      ctx.log.info('scan.backfill_done', {});
    else await saveBackfillState(ctx, BACKFILL_STATE, FRESH_STATE);
    return;
  }
  const prepared: Prepared[] = [];
  let skipped = 0;
  for (const row of rows) {
    const derived = await deriveKeys(ctx, credentialEnv, keyset, row);
    if (!derived) {
      skipped++;
      continue;
    }
    const code = derived.plain;
    const pass = { id: row.id, orgId: row.orgId, mode: row.mode };
    const quad = code === null ? null : await planPassQuad(ctx, pass, code);
    prepared.push({
      id: row.id,
      make: () => backfillGrant(ctx, row, derived.keys, derived.refs, quad),
      // Another mint took the planned code first: plan again and rebuild.
      remake:
        code === null
          ? undefined
          : async () =>
              backfillGrant(
                ctx,
                row,
                derived.keys,
                derived.refs,
                await planPassQuad(ctx, pass, code),
              ),
    });
  }
  const failed = await commitAll(ctx, db, prepared);
  const last = rows.at(-1);
  state = {
    after: last ? last.id : state.after,
    wrote: state.wrote + prepared.length - failed,
    failed: state.failed + failed,
    sweeps: state.sweeps,
  };
  await saveBackfillState(ctx, BACKFILL_STATE, state);
  ctx.log.info('scan.backfill', { passes: rows.length, skipped, failed });
}

/** `plain` is the freshly minted code from the seam, kept only to plan its quad row. */
type Derived = { keys: BackfillKeys; refs: string[]; plain: string | null };
type Prepared = {
  id: string;
  make: () => Grant | null;
  remake?: (() => Promise<Grant | null>) | undefined;
};

/** Compute the missing keys of one row, or log why it yields none. Malformed JSON only costs its hashes. */
async function deriveKeys(
  ctx: ServiceContext,
  credentialEnv: ServiceContext['env'],
  keyset: string,
  row: BackfillRow,
): Promise<Derived | null> {
  let message: string | null = null;
  let typed: unknown;
  try {
    message = row.passJson ? primaryBarcodeMessage(JSON.parse(row.passJson) as PassJson) : null;
  } catch {
    ctx.log.warn('scan.backfill_skip', { code: 'SCAN_BACKFILL_MALFORMED_PASS', passId: row.id });
  }
  try {
    typed = row.lookupInput
      ? (JSON.parse(row.personalization) as Record<string, unknown>)[row.lookupInput]
      : undefined;
  } catch {
    ctx.log.warn('scan.backfill_skip', {
      code: 'SCAN_BACKFILL_MALFORMED_PERSONALIZATION',
      passId: row.id,
    });
  }
  const typedValue = typeof typed === 'string' || typeof typed === 'number' ? String(typed) : null;
  const minted =
    row.scanCode === null ? await mintScanCode(ctx, { passId: row.id, orgId: row.orgId }) : null;
  const scanCode = minted?.code ?? null;
  // A stored placeholder carries no hash of its own: the code's digest stands in for it.
  const columnHash = row.scanCode !== null ? await codeHashOfColumn(row.scanCode) : null;
  const placeholder = message === SCAN_CODE_SENTINEL;
  // A message that holds the placeholder keys nothing: its literal is not the barcode a holder shows.
  const hashable = message?.includes(SCAN_CODE_SENTINEL) ? null : message;
  const [rawDigest, lookupHash, represented] = await Promise.all([
    hashable ? sha256Hex(hashable) : Promise.resolve(null),
    row.lookupHash === null && typedValue !== null
      ? lookupHashOf(typedValue)
      : Promise.resolve(null),
    Promise.all(
      [row.serial, scanCode, hashable, typedValue]
        .filter((value): value is string => value !== null)
        .map((value) =>
          scanCredentialKeys(credentialEnv, row.orgId, row.mode, value, false, undefined, keyset),
        ),
    ),
  ]);
  const messageDigest = placeholder ? columnHash : rawDigest;
  const barcodeHash = row.barcodeHash === null && row.removedAt === null ? messageDigest : null;
  if (scanCode === null && barcodeHash === null && lookupHash === null) {
    ctx.log.warn('scan.backfill_skip', { code: 'SCAN_BACKFILL_NOTHING_TO_WRITE', passId: row.id });
    return null;
  }
  const digests = [
    ...new Set(
      [row.barcodeHash, row.lookupHash, messageDigest, lookupHash, columnHash].filter(
        (value): value is string => value !== null,
      ),
    ),
  ];
  const directRefs = await Promise.all(
    digests.map((digest) => credentialTombstoneRef(credentialEnv, row.orgId, row.mode, digest)),
  );
  const refs = [
    ...new Set([...directRefs, ...represented.flatMap((entry) => entry.credentialTombstoneRefs)]),
  ];
  const seal = minted?.seal ?? null;
  return {
    keys: { scanCode: minted?.digest ?? null, barcodeHash, lookupHash, seal },
    refs,
    plain: scanCode,
  };
}

const CHUNK = 25;

/** A grant refusal (stale row, moved credential, suspended org) is a skip; anything else is a bug. */
const refusal = (error: unknown) => error instanceof AppError && error.status < 500;

async function commitOrRemake(g: Grant, entry: Prepared): Promise<void> {
  try {
    await g.commit();
  } catch (error) {
    if (!isQuadCollision(error) || !entry.remake) throw error;
    const again = await entry.remake();
    if (again) await again.commit();
  }
}

/** Commit in batches; a refused batch is retried one grant at a time. Returns how many were refused. */
async function commitAll(
  ctx: ServiceContext,
  db: D1Database,
  prepared: Prepared[],
): Promise<number> {
  let refused = 0;
  for (let start = 0; start < prepared.length; start += CHUNK) {
    const chunk = prepared.slice(start, start + CHUNK);
    try {
      await commitBackfill(
        db,
        chunk.map((entry) => entry.make()).filter((g): g is Grant => g !== null),
      );
      continue;
    } catch (error) {
      if (!refusal(error) && !isQuadCollision(error)) throw error;
    }
    for (const entry of chunk) {
      const g = entry.make();
      if (!g) {
        refused++;
        continue;
      }
      try {
        await commitOrRemake(g, entry);
      } catch (error) {
        if (!refusal(error)) throw error;
        refused++;
        ctx.log.warn('scan.backfill_skip', {
          code: 'SCAN_BACKFILL_REFUSED',
          passId: entry.id,
        });
      }
    }
  }
  return refused;
}

/**
 * Daily (`scan.purge`): purge live scans of orgs on the platform value and test scans by the sandbox window.
 * Orgs with retention epochs are swept by the minute hook `scan.retention` (`minuteScanRetention`).
 */
export async function dailyScans(ctx: ServiceContext): Promise<void> {
  const settings = await getPlatformSettings(ctx);
  const now = ctx.clock.now();
  // Live scans follow the retention plan (org values, floors, holds); test scans keep the sandbox window.
  await syncScanEpochs(ctx);
  const byEpoch = await scanEpochOrgs(ctx);
  const live = await sweepClass(ctx, 'scans', undefined, 'scans', byEpoch);
  const offline = await sweepClass(ctx, 'scans', undefined, 'scan_offline', byEpoch);
  const notes = await sweepClass(ctx, 'scans', undefined, 'pass_notes', byEpoch);
  const help = await sweepClass(ctx, 'scans', undefined, 'scan_help', byEpoch);
  const gates = await sweepClass(ctx, 'scans', undefined, 'scan_gates', byEpoch);
  const presence = await sweepClass(ctx, 'scans', undefined, 'scan_presence', byEpoch);
  const test = await purgeTestScans(ctx, now - settings['sandbox.purgeDays'] * DAY);
  const testNotes = await deleteNotesBefore(
    ctx.env.DB,
    'test',
    now - settings['sandbox.purgeDays'] * DAY,
  );
  const testHelp = await deleteHelpBefore(
    ctx.env.DB,
    'test',
    now - settings['sandbox.purgeDays'] * DAY,
  );
  const overrides = await deleteOverridesBefore(ctx.env.DB, now - OVERRIDE_KEEP_DAYS * DAY);
  ctx.log.info('scan.retention', {
    live,
    test,
    offline,
    notes,
    testNotes,
    help,
    testHelp,
    gates,
    presence,
    overrides,
  });
  await sweepEnrollments(ctx);
  await dailyPinDigest(ctx);
}
