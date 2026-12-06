import type { IdentifyOutcome, IdentifyVia } from '../../../shared/contracts/scan-identify.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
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
  notesShown: number;
  recentShown: number;
  idempotencyKey: string;
  inputHash: string;
}

/** The ledger row a retried read already wrote: the same actor and key. */
export const identifyByKey = (db: D1Database, actorKey: string, key: string) =>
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
     WHERE actor_key = ? AND idempotency_key = ?`,
    [actorKey, key],
  );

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
  g.insertSelect(
    'scan_identifies',
    [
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
      'notes_shown',
      'recent_shown',
      'idempotency_key',
      'input_hash',
      'at',
    ],
    [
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
      row.notesShown,
      row.recentShown,
      row.idempotencyKey,
      row.inputHash,
      row.at,
    ],
    { returning: ['id'] },
  );
  try {
    await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const twin = await identifyByKey(ctx.env.DB, actor.actorKey, row.idempotencyKey);
    if (!twin) throw error;
    return { id: twin.id, at: twin.at };
  }
  return { id: row.id, at: row.at };
}
