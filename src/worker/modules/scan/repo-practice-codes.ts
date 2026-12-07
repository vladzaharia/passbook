import { all } from '../../platform/db.ts';

export interface PracticeCodeRow {
  pass_id: string;
  persona_id: string;
  scan_code: string;
}

/**
 * The stored digest of the scannable code of each current pass of the kit whose mirror is `testSessionId`: the shared
 * ones and `staffId`'s own. Every row is a pass the kit build registered (`scan_practice_passes`), in
 * Test mode, in the org, with no rolling seed.
 */
export const practiceCodeRows = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  staffId: string,
) =>
  all<PracticeCodeRow>(
    db,
    `SELECT pp.pass_id,pp.persona_id,p.scan_code
     FROM scan_practice_kits k
     JOIN scan_practice_passes pp ON pp.org_id=k.org_id AND pp.live_session_id=k.live_session_id
       AND pp.template_id=k.template_id
     JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
     WHERE k.org_id=? AND k.test_session_id=? AND pp.archived_at IS NULL AND pp.slot=0
       AND (pp.staff_id IS NULL OR pp.staff_id=?)
       AND p.mode='test' AND p.scan_code IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id=p.id AND r.org_id=p.org_id)
     ORDER BY pp.persona_id,pp.generation`,
    [orgId, testSessionId, staffId],
  );
