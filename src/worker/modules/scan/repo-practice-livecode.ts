import { LIVECODE_PERSONA_IDS } from '../../../shared/staff-training/livecode-cases.ts';
import { first } from '../../platform/db.ts';

const PERSONAS = LIVECODE_PERSONA_IDS.map(() => '?').join(',');
const FROM = `FROM scan_practice_passes sp
  JOIN scan_practice_kits k ON k.live_session_id=sp.live_session_id AND k.org_id=sp.org_id
  JOIN passes p ON p.id=sp.pass_id AND p.org_id=sp.org_id
  WHERE sp.org_id=? AND k.test_session_id=? AND p.mode='test'
    AND sp.persona_id IN (${PERSONAS}) AND sp.voided_at IS NULL AND sp.archived_at IS NULL`;

/** The LiveCode persona a Test-mirror pass is, by its scan code. Null for any other pass or session. */
export const livecodePersonaByCode = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  scanCode: string,
) =>
  first<{ persona_id: string }>(db, `SELECT sp.persona_id ${FROM} AND p.scan_code=?`, [
    orgId,
    testSessionId,
    ...LIVECODE_PERSONA_IDS,
    scanCode,
  ]);

/** The same, by pass id. */
export const livecodePersonaByPass = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  passId: string,
) =>
  first<{ persona_id: string }>(db, `SELECT sp.persona_id ${FROM} AND p.id=?`, [
    orgId,
    testSessionId,
    ...LIVECODE_PERSONA_IDS,
    passId,
  ]);
