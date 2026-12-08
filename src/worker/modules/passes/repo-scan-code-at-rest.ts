import { type Grant, jobGrant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { all, first, stmt } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { upsertScanCodeSeal } from './repo-scan-code-seal.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

type Db = D1Database;

const PENDING = `EXISTS (SELECT 1 FROM pass_credential_transfers transfer
  WHERE transfer.pass_id = q.id AND transfer.state = 'pending')`;

/** The next page of passes that still hold a 26-character code, after `after` in id order, without a pending transfer. */
export async function legacyCodePage(db: Db, after: string, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT q.id FROM passes q WHERE length(q.scan_code) = 26 AND q.id > ? AND NOT ${PENDING}
     ORDER BY q.id LIMIT ?`,
    [after, limit],
  );
  return rows.map((r) => r.id);
}

/** Passes still holding a 26-character code, pending transfers included. */
export async function countLegacyCodes(db: Db): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM passes WHERE length(scan_code) = 26',
  );
  return row?.n ?? 0;
}

/** Passes that have no code yet: the kept backfill gives them one. */
export async function countUncoded(db: Db): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM passes WHERE scan_code IS NULL AND deleted_at IS NULL',
  );
  return row?.n ?? 0;
}

export interface LegacyPassRow {
  orgId: string;
  mode: 'live' | 'test';
  code: string;
  rowVersion: number;
  version: number;
  pendingPassJson: string | null;
}

export async function readLegacyPass(db: Db, id: string): Promise<LegacyPassRow | null> {
  const r = await first<{
    org_id: string;
    mode: 'live' | 'test';
    scan_code: string;
    row_version: number;
    version: number;
    pending_pass_json: string | null;
  }>(
    db,
    `SELECT org_id, mode, scan_code, row_version, version, pending_pass_json FROM passes
     WHERE id = ? AND length(scan_code) = 26`,
    [id],
  );
  return r
    ? {
        orgId: r.org_id,
        mode: r.mode,
        code: r.scan_code,
        rowVersion: r.row_version,
        version: r.version,
        pendingPassJson: r.pending_pass_json,
      }
    : null;
}

/** The keyed references of the codes this pass has rotated away. */
export async function rotatedRefs(db: Db, passId: string): Promise<string[]> {
  const rows = await all<{ old_code_hash: string }>(
    db,
    'SELECT old_code_hash FROM scan_code_rotations WHERE pass_id = ?',
    [passId],
  );
  return rows.map((r) => r.old_code_hash);
}

/** Every version of the pass that still holds its JSON. */
export async function unpurgedVersions(
  db: Db,
  passId: string,
): Promise<{ version: number; json: string }[]> {
  const rows = await all<{ version: number; pass_json: string }>(
    db,
    `SELECT version, pass_json FROM pass_versions
     WHERE pass_id = ? AND purged_at IS NULL AND pass_json IS NOT NULL ORDER BY version`,
    [passId],
  );
  return rows.map((r) => ({ version: r.version, json: r.pass_json }));
}

/** The pass's pending pass JSON, null when it has none. */
export async function readPendingJson(db: Db, passId: string): Promise<string | null> {
  const r = await first<{ pending_pass_json: string | null }>(
    db,
    'SELECT pending_pass_json FROM passes WHERE id = ?',
    [passId],
  );
  return r?.pending_pass_json ?? null;
}

/** The column set that writes a pending pass JSON; empty when there is none to write. */
export const pendingJsonSet = (json: string | null): { pending_pass_json?: string } =>
  json === null ? {} : { pending_pass_json: json };

export interface VersionTexts {
  version: number;
  personalization: string;
  json: string | null;
}

/** Every unpurged version's input and JSON. */
export async function versionTexts(db: Db, passId: string): Promise<VersionTexts[]> {
  const rows = await all<{ version: number; personalization: string; pass_json: string | null }>(
    db,
    `SELECT version, personalization, pass_json FROM pass_versions
     WHERE pass_id = ? AND purged_at IS NULL ORDER BY version`,
    [passId],
  );
  return rows.map((r) => ({
    version: r.version,
    personalization: r.personalization,
    json: r.pass_json,
  }));
}

/** A version's input and JSON rewritten, landing only while the pass is still at `rowVersion`. */
export const rewriteVersionTexts = (db: Db, passId: string, rowVersion: number, v: VersionTexts) =>
  stmt(
    db,
    `UPDATE pass_versions SET personalization = ?, pass_json = ?
     WHERE pass_id = ? AND version = ? AND purged_at IS NULL
       AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.row_version = ?)`,
    [v.personalization, v.json, passId, v.version, passId, rowVersion],
  );

/** Captured mail of the pass whose body carries the code, in any letter case (`lowerCode` is lower case). */
export async function mailCarrying(db: Db, passId: string, lowerCode: string): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM captured_emails
     WHERE pass_id = ? AND (instr(lower(html), ?) > 0 OR instr(lower(text), ?) > 0)`,
    [passId, lowerCode, lowerCode],
  );
  return rows.map((r) => r.id);
}

/** What the conversion writes for one pass; every JSON is already redacted. */
export interface ConversionPlan {
  passId: string;
  orgId: string;
  mode: 'live' | 'test';
  code: string;
  digest: string;
  rowVersion: number;
  version: number;
  /** The redacted pending JSON; null leaves it alone. */
  pendingPassJson: string | null;
  versions: { version: number; json: string }[];
  mailIds: string[];
  seal: ScanCodeSeal;
}

const noPendingTransfer = (passId: string): Check => ({
  reason: 'lineage',
  ok: (b) =>
    `NOT EXISTS (SELECT 1 FROM pass_credential_transfers transfer
      WHERE transfer.pass_id = ${b.bind(passId)} AND transfer.state = 'pending')`,
});

/** A pass's conversion: the grant, and the version rewrites that run before it in the same transaction. */
export interface PreparedConversion {
  grant: Grant;
  before: D1PreparedStatement[];
}

/**
 * The pass moves to its digest with its seal, and the stored JSON of its versions loses the code, in one
 * transaction. The version rewrites run first and land only while the pass still holds the code; the
 * grant then checks the row is as read (code, row version, no pending transfer) and refuses the whole
 * batch otherwise.
 */
export function prepareConversion(
  ctx: ServiceContext,
  db: Db,
  plan: ConversionPlan,
): PreparedConversion {
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.passes.scan_code_at_rest',
    job: 'passes.scan_code_at_rest',
    orgId: plan.orgId,
    mode: plan.mode,
    target: plan.passId,
    checks: [
      rowIs('passes', plan.passId, { scan_code: plan.code, row_version: plan.rowVersion }, 'stale'),
      noPendingTransfer(plan.passId),
    ],
  });
  g.update('passes', {
    set: {
      scan_code: plan.digest,
      ...(plan.pendingPassJson === null ? {} : { pending_pass_json: plan.pendingPassJson }),
    },
    where: { id: plan.passId, scan_code: plan.code },
    require: 'one',
  });
  upsertScanCodeSeal(g, plan.passId, plan.digest, plan.version, plan.seal);
  for (const id of plan.mailIds)
    g.delete('captured_emails', { where: { id, pass_id: plan.passId } });
  const before = plan.versions.map((v) =>
    stmt(
      db,
      `UPDATE pass_versions SET pass_json = ?
       WHERE pass_id = ? AND version = ? AND purged_at IS NULL
         AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.scan_code = ?)`,
      [v.json, plan.passId, v.version, plan.passId, plan.code],
    ),
  );
  return { grant: g, before };
}

/** One transaction for the prepared conversions; a refusal rolls all of them back. */
export async function commitConversions(db: Db, items: PreparedConversion[]): Promise<void> {
  if (items.length === 0) return;
  await grantedBatchWith(
    db,
    items.map((i) => i.grant),
    [],
    items.flatMap((i) => i.before),
  );
}

const BACKFILL_DONE_NOW: Check = {
  reason: 'lineage',
  ok: () =>
    `EXISTS (SELECT 1 FROM settings WHERE scope = 'system' AND key = 'scan.backfillDone' AND value = 'true')`,
};

const NO_LEGACY_CODE: Check = {
  reason: 'lineage',
  ok: () => 'NOT EXISTS (SELECT 1 FROM passes q WHERE length(q.scan_code) = 26)',
};

/** Records the finish, only while the key backfill is done and no 26-character code remains. False when either check refuses. */
export async function markAtRestDone(ctx: ServiceContext, doneKey: string): Promise<boolean> {
  const g = jobGrant(ctx, {
    purpose: 'platform.job.passes.scan_code_at_rest',
    job: 'passes.scan_code_at_rest',
    target: doneKey,
    checks: [BACKFILL_DONE_NOW, NO_LEGACY_CODE],
  });
  g.upsert(
    'settings',
    ['scope', 'key', 'value', 'updated_at'],
    ['system', doneKey, 'true', ctx.clock.now()],
    { update: ['value', 'updated_at'] },
  );
  try {
    await g.commit();
    return true;
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return false;
    throw error;
  }
}
