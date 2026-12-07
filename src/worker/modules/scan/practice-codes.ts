import type { PracticeCodes } from '../../../shared/contracts/scan-practice-codes.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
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
  const personas: PracticeCodes['personas'] = [];
  for (const r of rows) {
    // A pass whose sealed code cannot be read is left out and logged; the rest of the sheet still shows.
    const practiceCode = await scanCodeOf(ctx, {
      id: r.pass_id,
      orgId: actor.orgId,
      scanCodeDigest: r.scan_code,
    }).catch((error: unknown) => {
      if (!(error instanceof AppError) || error.code !== 'SCAN_CODE_SEAL_MISSING') throw error;
      ctx.log.error('scan.practice_code_unreadable', {
        orgId: actor.orgId,
        passId: r.pass_id,
        code: error.code,
      });
      return null;
    });
    if (practiceCode) personas.push({ personaId: r.persona_id, practiceCode });
  }
  ctx.log.info('scan.practice_codes_read', { orgId: actor.orgId, count: personas.length });
  return { personas };
}
