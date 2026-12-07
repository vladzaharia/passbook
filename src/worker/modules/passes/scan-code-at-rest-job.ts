import type { PassJson } from '../../../passkit/types.ts';
import { AppError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { BACKFILL_DONE } from '../scan/jobs.ts';
import { readSystemValue } from '../settings/repo.ts';
import { credentialTombstoneRef } from './credential-tombstones.ts';
import {
  type ConversionPlan,
  commitConversions,
  countLegacyCodes,
  countUncoded,
  legacyCodePage,
  mailCarrying,
  markAtRestDone,
  prepareConversion,
  readLegacyPass,
  rotatedRefs,
  unpurgedVersions,
} from './repo-scan-code-at-rest.ts';
import { primaryBarcodeMessage } from './scan-code.ts';
import {
  atRest,
  canonicalScanCode,
  redactSecret,
  SCAN_CODE_KIND,
  scanCodeDigest,
} from './scan-code-at-rest.ts';
import { sealScanCode } from './scan-code-seal.ts';

/** System setting: set once no 26-character code remains and the key backfill is done. */
export const AT_REST_DONE = 'passes.scanCodeAtRestDone';
const PAGE = 100;
const CHUNK = 25;
const MAX_ROWS = 2000;
const MAX_MS = 20_000;

/** A pass the conversion could not move: it stays as it is, is counted as skipped, and the rest go on. */
function logFailed(ctx: ServiceContext, orgId: string | null, passId: string, error: unknown) {
  ctx.log.error('passes.scan_code_at_rest_failed', {
    code:
      typeof error === 'string'
        ? error
        : error instanceof AppError
          ? error.code
          : 'SCAN_CODE_AT_REST_FAILED',
    orgId,
    passId,
  });
}

/** The JSON text with `code` (and, for an older version, the code its own barcode carries) replaced. Null when it is not JSON. */
function redactedText(
  text: string,
  code: string,
  rotatedBarcode: (message: string) => boolean,
): string | null {
  try {
    const parsed = JSON.parse(text) as PassJson;
    let out = JSON.stringify(redactSecret(SCAN_CODE_KIND, parsed, code));
    const message = primaryBarcodeMessage(parsed);
    // A code is letters and digits only, so it reads the same inside the JSON text.
    if (
      message !== null &&
      message !== code &&
      rotatedBarcode(message) &&
      /^[A-Za-z0-9]+$/.test(message)
    )
      out = out.replace(new RegExp(message, 'gi'), () => SCAN_CODE_KIND.sentinel);
    return out;
  } catch {
    return null;
  }
}

/** The rewrite of one pass, or null when its code or stored JSON cannot be rewritten (it stays as it is, is logged by id and counted). */
async function planOf(ctx: ServiceContext, id: string): Promise<ConversionPlan | null> {
  const db = ctx.env.DB;
  const row = await readLegacyPass(db, id);
  if (!row) return null;
  let code: string;
  try {
    code = canonicalScanCode(row.code);
  } catch {
    logFailed(ctx, row.orgId, id, 'SCAN_CODE_AT_REST_UNREADABLE');
    return null;
  }
  const refs = new Set(await rotatedRefs(db, id));
  const refOf = async (message: string) =>
    credentialTombstoneRef(ctx.env, row.orgId, row.mode, await sha256Hex(message));
  const rotated = new Set<string>();
  const versions = await unpurgedVersions(db, id);
  for (const v of versions) {
    try {
      const message = primaryBarcodeMessage(JSON.parse(v.json) as PassJson);
      if (message !== null && refs.has(await refOf(message))) rotated.add(message);
    } catch {
      // Not JSON: redactedText reports it below.
    }
  }
  const rewrites: { version: number; json: string }[] = [];
  for (const v of versions) {
    const json = redactedText(v.json, code, (m) => rotated.has(m));
    if (json === null) {
      logFailed(ctx, row.orgId, id, 'SCAN_CODE_AT_REST_UNREADABLE');
      return null;
    }
    if (json !== v.json) rewrites.push({ version: v.version, json });
  }
  let pending: string | null = null;
  if (row.pendingPassJson !== null) {
    pending = redactedText(row.pendingPassJson, code, () => false);
    if (pending === null) {
      logFailed(ctx, row.orgId, id, 'SCAN_CODE_AT_REST_UNREADABLE');
      return null;
    }
  }
  return {
    passId: id,
    orgId: row.orgId,
    mode: row.mode,
    code: row.code,
    digest: await scanCodeDigest(code),
    rowVersion: row.rowVersion,
    version: row.version,
    pendingPassJson: pending,
    versions: rewrites,
    mailIds: await mailCarrying(db, id, code.toLowerCase()),
    seal: await sealScanCode(ctx.env, code, id, row.orgId),
  };
}

/** Commits a chunk; a chunk that fails is retried one pass at a time. Returns how many passes converted. */
async function commitChunk(
  ctx: ServiceContext,
  items: { id: string; plan: ConversionPlan }[],
): Promise<number> {
  const db = ctx.env.DB;
  try {
    await commitConversions(
      db,
      items.map((i) => prepareConversion(ctx, db, i.plan)),
    );
    return items.length;
  } catch {
    // Retried one at a time below, so one pass cannot hold the others. A grant commits once: each try prepares its own.
  }
  let converted = 0;
  for (const { id, plan } of items) {
    try {
      await commitConversions(db, [prepareConversion(ctx, db, plan)]);
      converted++;
    } catch (error) {
      logFailed(ctx, plan.orgId, id, error);
    }
  }
  return converted;
}

/**
 * Minute: moves passes that still hold their 26-character code to the digest with a seal, and takes
 * the code out of their stored JSON, older versions and captured mail. A pass with a pending
 * transfer waits. Runs only while the redaction switch is on, and finishes by setting
 * `passes.scanCodeAtRestDone` once no 26-character code remains and the key backfill is done.
 */
export async function convertScanCodesAtRest(ctx: ServiceContext): Promise<void> {
  if (!atRest.redact) return;
  const db = ctx.env.DB;
  if ((await readSystemValue(db, AT_REST_DONE)) === true) return;
  const backfillDone = (await readSystemValue(db, BACKFILL_DONE)) === true;
  if (!backfillDone)
    ctx.log.warn('passes.scan_code_at_rest_backfill_pending', {
      code: 'SCAN_CODE_AT_REST_BACKFILL_PENDING',
      pending: await countUncoded(db),
    });
  const started = ctx.clock.now();
  let after = '';
  let seen = 0;
  let converted = 0;
  let skipped = 0;
  while (seen < MAX_ROWS && ctx.clock.now() - started < MAX_MS) {
    const ids = await legacyCodePage(db, after, PAGE);
    if (ids.length === 0) break;
    after = ids[ids.length - 1] as string;
    seen += ids.length;
    const items: { id: string; plan: ConversionPlan }[] = [];
    for (const id of ids) {
      try {
        const plan = await planOf(ctx, id);
        if (plan) items.push({ id, plan });
        else skipped++;
      } catch (error) {
        logFailed(ctx, null, id, error);
        skipped++;
      }
    }
    for (let at = 0; at < items.length; at += CHUNK) {
      const chunk = items.slice(at, at + CHUNK);
      const done = await commitChunk(ctx, chunk);
      converted += done;
      skipped += chunk.length - done;
    }
  }
  const remaining = await countLegacyCodes(db);
  if (converted + skipped > 0)
    ctx.log.info('passes.scan_code_at_rest', { converted, skipped, remaining });
  if (remaining === 0 && backfillDone) await markAtRestDone(ctx, AT_REST_DONE);
}
