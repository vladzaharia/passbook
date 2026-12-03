import { first, run } from '../../platform/db.ts';

export type LinkUseKind = 'download' | 'google' | 'samsung';

const KINDS: LinkUseKind[] = ['download', 'google', 'samsung'];

/** SQL: the pass aliased `alias` has no active staff badge link. One predicate for every list that leaves linked passes out. */
export const notBadgeLinked = (alias: string) =>
  `NOT EXISTS (SELECT 1 FROM scan_staff_badges sbl WHERE sbl.pass_id = ${alias}.id AND sbl.ended_at IS NULL)`;

/** True while the pass has an active staff badge link (`scan_staff_badges`); with `orgId`, only within that org. */
export async function hasActiveBadgeLink(
  db: D1Database,
  passId: string,
  orgId?: string,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM scan_staff_badges b ${orgId ? 'JOIN passes p ON p.id = b.pass_id' : ''}
     WHERE b.pass_id = ? AND b.ended_at IS NULL ${orgId ? 'AND p.org_id = ?' : ''} LIMIT 1`,
    orgId ? [passId, orgId] : [passId],
  );
  return row !== null;
}

/** The org of the pass's active badge link, or null when it has none. */
export async function badgeLinkOrgOf(db: D1Database, passId: string): Promise<string | null> {
  const row = await first<{ o: string }>(
    db,
    'SELECT org_id AS o FROM scan_staff_badges WHERE pass_id = ? AND ended_at IS NULL LIMIT 1',
    [passId],
  );
  return row?.o ?? null;
}

/**
 * Records the first use of one link generation, in one statement that also reads "linked" and the
 * generation: `claimed`, `used` (linked and already spent, or the link rotated meanwhile), or `unlinked`.
 */
export async function claimLinkUse(
  db: D1Database,
  input: { passId: string; kind: LinkUseKind; generation: number; now: number },
): Promise<'claimed' | 'used' | 'unlinked'> {
  const { changes } = await run(
    db,
    `INSERT INTO pass_link_uses (pass_id, kind, link_generation, used_at)
     SELECT p.id, ?, p.link_generation, ? FROM passes p
     WHERE p.id = ? AND p.link_generation = ?
       AND EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.pass_id = p.id AND b.ended_at IS NULL)
     ON CONFLICT DO NOTHING`,
    [input.kind, input.now, input.passId, input.generation],
  );
  if (changes === 1) return 'claimed';
  return (await hasActiveBadgeLink(db, input.passId)) ? 'used' : 'unlinked';
}

/** Gives back the claim made at `usedAt`; a later claim of the same link is not touched. */
export async function releaseLinkUse(
  db: D1Database,
  input: { passId: string; kind: LinkUseKind; generation: number; usedAt: number },
): Promise<void> {
  await run(
    db,
    'DELETE FROM pass_link_uses WHERE pass_id = ? AND kind = ? AND link_generation = ? AND used_at = ?',
    [input.passId, input.kind, input.generation, input.usedAt],
  );
}

/** Spends every kind of the pass's current link, so a link mailed before the pass was linked is dead. */
export async function spendCurrentLinks(
  db: D1Database,
  passId: string,
  now: number,
): Promise<void> {
  await run(
    db,
    `INSERT INTO pass_link_uses (pass_id, kind, link_generation, used_at)
     SELECT p.id, k.value, p.link_generation, ? FROM passes p, json_each(?) k WHERE p.id = ?
     ON CONFLICT DO NOTHING`,
    [now, JSON.stringify(KINDS), passId],
  );
}
