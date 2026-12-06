import type { PracticeCodes } from '../../../shared/contracts/scan-practice-codes.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { kitByMirror } from './repo-practice.ts';
import { practiceCodeRows } from './repo-practice-codes.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';

/** Every refusal is this one answer: nothing tells a Live device, another org or a missing kit apart. */
const unavailable = () => new NotFoundError('Not found.', 'PRACTICE_CODES_NOT_FOUND');

/**
 * The Test mirror's practice codes for the "No printout" sheet. Decided here from stored rows, never
 * from what the device says: the actor's mode, org and session come from its guard; the kit is the one
 * whose mirror that session is; each pass is re-read as a Test pass the kit build registered.
 */
export async function practiceCodes(ctx: ServiceContext, actor: ScanActor): Promise<PracticeCodes> {
  const db = ctx.env.DB;
  const session = actor.scanningSession;
  const staff = actor.staff;
  const kit =
    staff &&
    session &&
    session.status !== 'ended' &&
    actor.principal === 'scanner' &&
    !actor.apiKeyId &&
    !actor.terminal &&
    actor.mode === 'test'
      ? await kitByMirror(db, actor.orgId, session.id)
      : null;
  const live = kit ? await scanningSessionRow(db, actor.orgId, kit.live_session_id) : null;
  if (
    !staff ||
    !session ||
    !kit?.template_id ||
    !live ||
    live.deleted_at !== null ||
    live.status === 'ended'
  ) {
    ctx.log.info('scan.practice_codes_refused', { orgId: actor.orgId });
    throw unavailable();
  }
  const rows = await practiceCodeRows(db, actor.orgId, session.id, staff.id);
  ctx.log.info('scan.practice_codes_read', { orgId: actor.orgId, count: rows.length });
  return { personas: rows.map((r) => ({ personaId: r.persona_id, practiceCode: r.scan_code })) };
}
