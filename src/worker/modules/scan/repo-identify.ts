import type { IdentifyOutcome, IdentifyVia } from '../../../shared/contracts/scan-identify.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import type { RollingChannel } from '../../../shared/rolling-code.ts';
import { lt } from '../../platform/authority-expr.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { IDEMPOTENCY_TTL_MS } from '../../platform/idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface IdentifyLedgerRow {
  id: string;
  at: number;
  outcome: IdentifyOutcome;
  reason: string | null;
  passId: string | null;
  templateId: string | null;
  method: string | null;
  via: IdentifyVia;
  rollingStep: number | null;
  rollingChannel: RollingChannel | null;
  notesShown: number;
  recentShown: number;
  idempotencyKey: string;
  inputHash: string;
}

/** The ledger row a retried read already wrote: the same org, mode, actor and key. */
export const identifyByKey = (
  db: D1Database,
  actor: Pick<ScanActor, 'orgId' | 'mode' | 'actorKey'>,
  key: string,
) =>
  first<{
    id: string;
    at: number;
    outcome: IdentifyOutcome;
    reason: string | null;
    pass_id: string | null;
    rolling_step: number | null;
    input_hash: string | null;
  }>(
    db,
    `SELECT id, at, outcome, reason, pass_id, rolling_step, input_hash FROM scan_identifies
     WHERE org_id = ? AND mode = ? AND actor_key = ? AND idempotency_key = ?`,
    [actor.orgId, actor.mode, actor.actorKey, key],
  );

/** The loser of a race on one key re-reads the winner's row and applies the same-input rule. */
async function twinOf(
  ctx: ServiceContext,
  actor: ScanActor,
  row: IdentifyLedgerRow,
  error: unknown,
): Promise<{ id: string; at: number }> {
  const twin = await identifyByKey(ctx.env.DB, actor, row.idempotencyKey);
  if (!twin) throw error ?? new Error('The identify row was not written.');
  if (twin.input_hash !== row.inputHash)
    throw new ConflictError(SCAN_IDENTIFY_COPY.errors.IDENTIFY_KEY_REUSED, 'IDENTIFY_KEY_REUSED');
  return { id: twin.id, at: twin.at };
}

/**
 * One `scan_identifies` row per look up, through the scan write grant: the actor's epochs are checked and
 * nothing else is written. A retried read answers with the first row's id and time.
 */
export async function recordIdentify(
  ctx: ServiceContext,
  actor: ScanActor,
  row: IdentifyLedgerRow,
): Promise<{ id: string; at: number }> {
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.identify',
    now: row.at,
    ...(row.templateId ? { templateId: row.templateId } : {}),
    tables: ['scan_identifies'],
  });
  const columns = [
    'id',
    'scanner_id',
    'actor_key',
    'staff_id',
    'api_key_id',
    'user_id',
    'pass_id',
    'template_id',
    'outcome',
    'reason',
    'method',
    'via',
    'rolling_step',
    'rolling_channel',
    'notes_shown',
    'recent_shown',
    'idempotency_key',
    'input_hash',
    'at',
  ];
  const values = [
    row.id,
    actor.scanner?.id ?? null,
    actor.actorKey,
    actor.staff?.id ?? null,
    actor.apiKeyId ?? null,
    actor.actor.type === 'user' ? actor.actor.id : null,
    row.passId,
    row.templateId,
    row.outcome,
    row.reason,
    row.method,
    row.via,
    row.rollingStep,
    row.rollingChannel,
    row.notesShown,
    row.recentShown,
    row.idempotencyKey,
    row.inputHash,
    row.at,
  ];
  // A key past the idempotency window is fresh input: the old row keeps its history and releases the key.
  g.update('scan_identifies', {
    set: { idempotency_key: null },
    where: {
      actor_key: actor.actorKey,
      idempotency_key: row.idempotencyKey,
      at: lt(row.at - IDEMPOTENCY_TTL_MS),
    },
  });
  g.insertSelect('scan_identifies', columns, values);
  try {
    await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    return twinOf(ctx, actor, row, error);
  }
  return { id: row.id, at: row.at };
}

export interface OriginRow {
  id: string;
  pass_id: string | null;
  outcome: string;
  at: number;
  actor_key: string;
  used_scan_id: string | null;
  rolling_step: number | null;
  rolling_channel: RollingChannel | null;
  handle_ref: string | null;
  own: number;
}

/**
 * The ledger row an act names, in one read. `own` marks a row this very key already used, so a retry of a
 * finished check-in still replays its first answer.
 */
export const readOriginRow = (
  db: D1Database,
  actor: ScanActor,
  idempotencyKey: string,
  identifyId: string,
) =>
  first<OriginRow>(
    db,
    `SELECT i.id, i.pass_id, i.outcome, i.at, i.actor_key, i.used_scan_id, i.rolling_step, i.rolling_channel,
       (SELECT r.handle_ref FROM pass_rolling r WHERE r.pass_id = i.pass_id AND r.org_id = i.org_id AND r.mode = i.mode) AS handle_ref,
       EXISTS (SELECT 1 FROM scans s WHERE s.id = i.used_scan_id AND s.actor_key = ? AND s.idempotency_key = ?) AS own
     FROM scan_identifies i WHERE i.id = ? AND i.org_id = ? AND i.mode = ?`,
    [actor.actorKey, idempotencyKey, identifyId, actor.orgId, actor.mode],
  );
