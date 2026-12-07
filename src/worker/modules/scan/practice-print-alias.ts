import type { ScanInput } from '../../../shared/contracts/scan-act.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { practiceCodeOf } from './practice-kit.ts';
import { currentPasses } from './repo-practice.ts';
import { claimSpareStmt } from './repo-practice-claims.ts';
import { printPassByCode } from './repo-practice-print.ts';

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
  const staffId = actor.staff.id;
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
    staffId,
    personaId: print.persona_id,
  };
  const ownOf = async () =>
    (await currentPasses(db, actor.orgId, place.liveSessionId, place.templateId, staffId)).find(
      (r) => r.staff_id === staffId && r.persona_id === place.personaId,
    );
  let own = await ownOf();
  if (!own) {
    // Also from the read-only /resolve: the read must name the pass the act will take, so it claims too (own staff, one per persona).
    await claimSpareStmt(db, place).run();
    own = await ownOf();
  }
  if (!own) {
    ctx.log.info('scan.practice_print_unclaimed', { orgId: actor.orgId, code: 'PRACTICE_REFILL' });
    return null;
  }
  const code = await practiceCodeOf(ctx, actor.orgId, own);
  return code ? { ...input, code } : null;
}
