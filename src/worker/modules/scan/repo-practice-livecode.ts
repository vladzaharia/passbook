import { LIVECODE_PERSONA_IDS } from '../../../shared/staff-training/livecode-cases.ts';
import { first } from '../../platform/db.ts';

const PERSONAS = LIVECODE_PERSONA_IDS.map(() => '?').join(',');
const FROM = `FROM scan_practice_passes sp
  JOIN scan_practice_kits k ON k.live_session_id=sp.live_session_id AND k.org_id=sp.org_id
  JOIN passes p ON p.id=sp.pass_id AND p.org_id=sp.org_id
  WHERE sp.org_id=? AND k.test_session_id=? AND p.mode='test'
    AND NOT EXISTS (SELECT 1 FROM pass_rolling rl WHERE rl.org_id=p.org_id AND rl.mode=p.mode AND rl.pass_id=p.id)
    AND sp.persona_id IN (${PERSONAS}) AND sp.voided_at IS NULL AND sp.archived_at IS NULL`;

/** The LiveCode persona a Test-mirror pass is, by its stored scan code (the digest). Null for any other pass or session. */
export const livecodePersonaByCode = (
  db: D1Database,
  orgId: string,
  testSessionId: string,
  scanCodeDigest: string,
) =>
  first<{ persona_id: string }>(db, `SELECT sp.persona_id ${FROM} AND p.scan_code=?`, [
    orgId,
    testSessionId,
    ...LIVECODE_PERSONA_IDS,
    scanCodeDigest,
  ]);
