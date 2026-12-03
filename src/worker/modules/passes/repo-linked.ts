import { first, run } from '../../platform/db.ts';

export type LinkUseKind = 'download' | 'google' | 'samsung';

/** True while the pass has an active staff badge link (`scan_staff_badges`). */
export async function hasActiveBadgeLink(db: D1Database, passId: string): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    'SELECT 1 AS n FROM scan_staff_badges WHERE pass_id = ? AND ended_at IS NULL LIMIT 1',
    [passId],
  );
  return row !== null;
}

/** Records the first use of one link generation; false when it was already used. */
export async function claimLinkUse(
  db: D1Database,
  input: { passId: string; kind: LinkUseKind; generation: number; now: number },
): Promise<boolean> {
  const { changes } = await run(
    db,
    `INSERT INTO pass_link_uses (pass_id, kind, link_generation, used_at) VALUES (?, ?, ?, ?)
     ON CONFLICT DO NOTHING`,
    [input.passId, input.kind, input.generation, input.now],
  );
  return changes === 1;
}

/** Gives a claim back when the use delivered nothing. */
export async function releaseLinkUse(
  db: D1Database,
  input: { passId: string; kind: LinkUseKind; generation: number },
): Promise<void> {
  await run(
    db,
    'DELETE FROM pass_link_uses WHERE pass_id = ? AND kind = ? AND link_generation = ?',
    [input.passId, input.kind, input.generation],
  );
}
