import { all, chunk, first, placeholders } from '../../platform/db.ts';

/** Which of these pass refs sit in another open request of this kind: one erasure per pass at a time. */
export async function takenRefs(
  db: D1Database,
  orgId: string,
  kind: string,
  refs: string[],
  exceptId: string,
): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const part of chunk(refs, 90)) {
    const rows = await all<{ pass_ref: string }>(
      db,
      `SELECT p.pass_ref FROM data_request_passes p JOIN data_requests r ON r.id = p.request_id
       WHERE r.org_id = ? AND r.kind = ? AND r.id <> ? AND r.state IN ('open', 'erasing', 'on_hold')
         AND p.released_at IS NULL AND p.pass_ref IN (${placeholders(part.length)})`,
      [orgId, kind, exceptId, ...part],
    );
    for (const r of rows) taken.add(r.pass_ref);
  }
  return taken;
}

/**
 * True when an earlier open request of the same kind shares a pass with this one. Two filings that passed the
 * check at once both land; this orders them by (created_at, id), so exactly one is the loser.
 */
export const lostRace = async (db: D1Database, id: string): Promise<boolean> =>
  (await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM data_requests me
     JOIN data_request_passes mp ON mp.request_id = me.id
     JOIN data_request_passes op ON op.pass_ref = mp.pass_ref AND op.request_id <> me.id AND op.released_at IS NULL
     JOIN data_requests o ON o.id = op.request_id
     WHERE me.id = ? AND o.org_id = me.org_id AND o.kind = me.kind
       AND o.state IN ('open', 'erasing', 'on_hold')
       AND (o.created_at < me.created_at OR (o.created_at = me.created_at AND o.id < me.id)) LIMIT 1`,
    [id],
  )) !== null;
