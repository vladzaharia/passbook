import { all, first } from '../../platform/db.ts';
import type { PracticePassRow } from './repo-practice.ts';
import type { ClaimPlace } from './repo-practice-claims.ts';

/**
 * The slot of a per-person persona's print pass: the one a printed guide shows. It has no person, is
 * never a spare (spares are slot > 0) and is never claimed, archived by a reset or counted as a person's
 * own (those are slot 0), so the printed code lasts as long as the kit's template.
 */
export const PRINT_SLOT = -1;

/** The print passes of a kit's current template, one per per-person persona. */
export const printPasses = (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  templateId: string,
) =>
  all<PracticePassRow>(
    db,
    `SELECT pp.pass_id,pp.persona_id,pp.template_id,pp.staff_id,pp.generation,p.scan_code,p.status
     FROM scan_practice_passes pp JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
     WHERE pp.org_id=? AND pp.live_session_id=? AND pp.template_id=? AND pp.archived_at IS NULL
       AND p.mode='test' AND pp.slot=? AND pp.staff_id IS NULL
     ORDER BY pp.persona_id`,
    [orgId, liveSessionId, templateId, PRINT_SLOT],
  );

/** The print pass a scan code digest is, in the kit whose mirror is `testSessionId`; null for any other code. */
export const printPassByCode = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  scanCodeDigest: string,
) =>
  first<{ persona_id: string; live_session_id: string; template_id: string }>(
    db,
    `SELECT pp.persona_id,pp.live_session_id,pp.template_id
     FROM scan_practice_passes pp
     JOIN scan_practice_kits k ON k.live_session_id=pp.live_session_id AND k.org_id=pp.org_id
       AND pp.template_id=k.template_id
     JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
     WHERE pp.org_id=? AND k.test_session_id=? AND pp.slot=? AND pp.staff_id IS NULL
       AND pp.archived_at IS NULL AND pp.voided_at IS NULL AND p.mode='test' AND p.scan_code=?`,
    [orgId, testSessionId, PRINT_SLOT, scanCodeDigest],
  );

/** The person's own current pass of a persona (id and stored scan code digest), null while they hold none. */
export const ownPassCode = (db: D1Database, c: ClaimPlace & { personaId: string }) =>
  first<{ pass_id: string; scan_code: string }>(
    db,
    `SELECT pp.pass_id,p.scan_code FROM scan_practice_passes pp
     JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
     WHERE pp.org_id=? AND pp.live_session_id=? AND pp.template_id=? AND pp.persona_id=?
       AND pp.staff_id=? AND pp.slot=0 AND pp.archived_at IS NULL AND pp.voided_at IS NULL
       AND p.mode='test' AND p.scan_code IS NOT NULL`,
    [c.orgId, c.liveSessionId, c.templateId, c.personaId, c.staffId],
  );
