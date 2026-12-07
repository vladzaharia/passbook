import { all } from '../../platform/db.ts';
import type { PracticePassRow } from './repo-practice.ts';

/**
 * The lowest unclaimed spare of each persona the shared passes lack, for a print that has no person.
 * A per-person persona has no shared pass, only spares a scanner later claims.
 */
export const firstSpares = (
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  templateId: string,
  personaIds: readonly string[],
) =>
  personaIds.length === 0
    ? Promise.resolve([] as PracticePassRow[])
    : all<PracticePassRow>(
        db,
        `SELECT pp.pass_id,pp.persona_id,pp.template_id,pp.staff_id,pp.generation,p.scan_code,p.status
         FROM scan_practice_passes pp JOIN passes p ON p.id=pp.pass_id AND p.org_id=pp.org_id
         WHERE pp.org_id=? AND pp.live_session_id=? AND pp.template_id=? AND pp.archived_at IS NULL
           AND p.mode='test' AND pp.staff_id IS NULL AND pp.slot>0
           AND pp.persona_id IN (${personaIds.map(() => '?').join(',')})
           AND pp.slot=(SELECT MIN(q.slot) FROM scan_practice_passes q WHERE q.org_id=pp.org_id
             AND q.live_session_id=pp.live_session_id AND q.template_id=pp.template_id
             AND q.persona_id=pp.persona_id AND q.staff_id IS NULL AND q.slot>0 AND q.archived_at IS NULL)`,
        [orgId, liveSessionId, templateId, ...personaIds],
      );
