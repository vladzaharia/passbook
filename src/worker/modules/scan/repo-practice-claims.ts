import { first, stmt } from '../../platform/db.ts';

/** Where a person's own practice passes are: one kit, one template, one person. */
export interface ClaimPlace {
  orgId: string;
  liveSessionId: string;
  templateId: string;
  staffId: string;
}

const SPARE = `org_id=? AND live_session_id=? AND template_id=? AND staff_id IS NULL AND slot>0
  AND archived_at IS NULL`;

/**
 * Gives the person the lowest spare of a persona unless they already hold one. The generation is one
 * past their last retired one, so both personas of a claim share it.
 */
export const claimSpareStmt = (db: D1Database, c: ClaimPlace & { personaId: string }) =>
  stmt(
    db,
    `UPDATE scan_practice_passes SET staff_id=?,slot=0,
       generation=(SELECT COALESCE(MAX(generation),0)+1 FROM scan_practice_passes
         WHERE org_id=? AND live_session_id=? AND staff_id=? AND archived_at IS NOT NULL)
     WHERE pass_id=(SELECT pass_id FROM scan_practice_passes WHERE ${SPARE} AND persona_id=?
         ORDER BY slot LIMIT 1)
       AND NOT EXISTS(SELECT 1 FROM scan_practice_passes WHERE org_id=? AND live_session_id=?
         AND template_id=? AND persona_id=? AND staff_id=? AND slot=0 AND archived_at IS NULL)`,
    [
      c.staffId,
      c.orgId,
      c.liveSessionId,
      c.staffId,
      c.orgId,
      c.liveSessionId,
      c.templateId,
      c.personaId,
      c.orgId,
      c.liveSessionId,
      c.templateId,
      c.personaId,
      c.staffId,
    ],
  );

/** Retires the person's passes in the kit only while a spare of every listed persona is left. */
export const archiveIfSparesStmt = (
  db: D1Database,
  c: ClaimPlace,
  personaIds: readonly string[],
  now: number,
) =>
  stmt(
    db,
    `UPDATE scan_practice_passes SET archived_at=?
     WHERE org_id=? AND live_session_id=? AND staff_id=? AND archived_at IS NULL
       AND (SELECT COUNT(DISTINCT persona_id) FROM scan_practice_passes WHERE ${SPARE}
         AND persona_id IN (${personaIds.map(() => '?').join(',')}))=?`,
    [
      now,
      c.orgId,
      c.liveSessionId,
      c.staffId,
      c.orgId,
      c.liveSessionId,
      c.templateId,
      ...personaIds,
      personaIds.length,
    ],
  );

/** A batch condition: the person's passes were retired at `now` (by `archiveIfSparesStmt`). */
export const retiredAt = (c: ClaimPlace, now: number) =>
  [
    `EXISTS(SELECT 1 FROM scan_practice_passes WHERE org_id=? AND live_session_id=? AND staff_id=?
      AND archived_at=?)`,
    [c.orgId, c.liveSessionId, c.staffId, now],
  ] as const;

/** Whether a spare or shared slot is already filled, read just before signing a pass for it. */
export const slotHeld = async (
  db: D1Database,
  p: { orgId: string; liveSessionId: string; templateId: string; personaId: string; slot: number },
) =>
  (await first<{ one: number }>(
    db,
    `SELECT 1 AS one FROM scan_practice_passes WHERE org_id=? AND live_session_id=? AND template_id=?
       AND persona_id=? AND staff_id IS NULL AND slot=? AND archived_at IS NULL`,
    [p.orgId, p.liveSessionId, p.templateId, p.personaId, p.slot],
  )) !== null;

/** Staff who can sign in, which sizes the spare pool. */
export const activeStaffCount = async (db: D1Database, orgId: string) =>
  (
    await first<{ n: number }>(
      db,
      'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id=? AND disabled_at IS NULL',
      [orgId],
    )
  )?.n ?? 0;
