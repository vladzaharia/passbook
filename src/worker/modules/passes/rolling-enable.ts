import { rollingOf } from '../../../passkit/template/scan-rolling.ts';
import { exists } from '../../platform/authority-cond.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { BadRequestError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { resolveTemplate } from './builder.ts';
import type { TenantPassWrite } from './http.ts';
import { getPassForWrite } from './pass-access.ts';
import { publishPass } from './publish.ts';
import { hasRolling, insertRolling, passFence } from './repo-rolling.ts';
import { insertRollingState } from './repo-rolling-state.ts';
import { assertTemplateRolls, prepareRollingSeed } from './rolling-keys.ts';
import type { ScopeArg } from './scope.ts';
import type { Actor } from './service.ts';

/**
 * Starts rolling codes on an active pass whose template rolls. One batch: the sealed seed, its Apple
 * schedule row and the pass's version bump, so Wallet fetches the pass again and gets its first rolling
 * code. The plan flag `passes.rolling` is checked in that batch, uncached. A pass that already rolls
 * is left as it is.
 */
export async function enableRolling(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority: TenantPassWrite,
): Promise<void> {
  const pass = await getPassForWrite(ctx.env.DB, passId, scope);
  if (pass.removedAt !== null || pass.status !== 'active')
    throw new ConflictError('Only an active pass can roll its code.', 'PASS_NOT_ACTIVE');
  if (await hasRolling(ctx.env.DB, pass.orgId, pass.id)) return;
  const { manifest } = await resolveTemplate(
    ctx,
    pass.orgId,
    pass.templateId,
    pass.templateVersion,
  );
  assertTemplateRolls(manifest);
  const interval = rollingOf(manifest)?.interval;
  if (interval === undefined)
    throw new BadRequestError('The template rolling setting is not valid.', 'ROLLING_INVALID');
  const plan = await prepareRollingSeed(
    ctx,
    await loadKekRing(ctx.env),
    pass.orgId,
    pass.id,
    pass.mode,
  );
  const now = ctx.clock.now();
  await publishPass(ctx, {
    passId: pass.id,
    orgScope: scope,
    cause: actor.type === 'api_key' ? 'api' : 'admin',
    actor,
    force: true,
    rolling: true,
    authority,
    extraChecks: [entitled('passes.rolling')],
    alsoCommit: (g, version) => {
      // The pass row is already bumped here, so the fence is the new version.
      insertRolling(g, plan, { intervalS: interval, expectedVersion: version, now });
      // The live code is the credential now: the static row stops resolving with the seed's arrival.
      g.update('pass_quad_codes', {
        set: { retired_at: now },
        where: { pass_id: pass.id, source: 'pass', retired_at: null },
        when: [exists('passes', passFence(pass.id, version))],
      });
      insertRollingState(g, pass.id, version);
    },
  });
  await recordAudit(ctx, {
    orgId: pass.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'pass.rolling_enabled',
    targetType: 'pass',
    targetId: pass.id,
    detail: { intervalS: interval },
  });
}
