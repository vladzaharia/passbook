import type { ScanInput } from '../../../shared/contracts/scan-act.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { claimSpareStmt } from './repo-practice-claims.ts';
import { ownPassCode, printPassByCode } from './repo-practice-print.ts';

/**
 * A printed guide shows one print pass per per-person persona, so every trainee scans the same paper
 * code. In a Test mirror's practice, a signed-in person's read of that code means their own pass of the
 * persona (claimed from the spares if they hold none), so Taylor is Green once and Already in after, for
 * each trainee. Null, with no read, for a Live actor, an admin, a terminal or key, an admin scope, a tag,
 * a pass id or a scan with nobody signed in (the print pass is then scanned as itself, one shared state).
 * Null too when no spare is left to claim. It only swaps the code: limits and miss counters see the
 * ordinary scan.
 */
export async function practicePrintAliasOf(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanInput,
  scope?: unknown,
): Promise<ScanInput | null> {
  if (actor.mode !== 'test' || actor.principal !== 'scanner' || actor.terminal || actor.apiKeyId)
    return null;
  if (scope || !actor.staff || !('code' in input)) return null;
  const sessionId = scopeSessionId(actor);
  const key = sessionId ? codeKeyOf(cleanCode(input.code)) : null;
  if (!sessionId || !key) return null;
  const db = ctx.env.DB;
  const print = await printPassByCode(db, actor.orgId, sessionId, await scanCodeDigest(key));
  if (!print) return null;
  const place = {
    orgId: actor.orgId,
    liveSessionId: print.live_session_id,
    templateId: print.template_id,
    staffId: actor.staff.id,
    personaId: print.persona_id,
  };
  let own = await ownPassCode(db, place);
  if (!own) {
    // Also from the read-only /resolve: the read must name the pass the act will take, so it claims too (own staff, one per persona).
    await claimSpareStmt(db, place).run();
    own = await ownPassCode(db, place);
  }
  if (!own) {
    ctx.log.info('scan.practice_print_unclaimed', { orgId: actor.orgId, code: 'PRACTICE_REFILL' });
    return null;
  }
  const code = await scanCodeOf(ctx, {
    id: own.pass_id,
    orgId: actor.orgId,
    scanCodeDigest: own.scan_code,
  }).catch((error: unknown) => {
    if (!(error instanceof AppError) || error.code !== 'SCAN_CODE_SEAL_MISSING') throw error;
    ctx.log.error('scan.practice_code_unreadable', {
      orgId: actor.orgId,
      passId: own.pass_id,
      code: error.code,
    });
    return null;
  });
  return code ? { ...input, code } : null;
}
