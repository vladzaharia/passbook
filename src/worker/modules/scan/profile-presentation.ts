import type { Grant } from '../../platform/authority.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  consumeVerdict,
  sharedByReference,
  sharedVerdictChecks,
} from '../carriers/repo-verdicts.ts';
import type { ScanActor } from './actor.ts';
import {
  consumePresentation,
  presentationChanged,
  presentationChecks,
  reservationOf,
} from './presentation-proof.ts';

/** The trusted receipt determines the authority. A caller cannot choose a proof level or supply a pass. */
export async function profilePresentation(ctx: ServiceContext, actor: ScanActor, token: string) {
  const digest = await sha256Hex(token);
  const [local, shared] = await Promise.all([
    reservationOf(ctx, actor, digest, true),
    sharedByReference(ctx, actor, digest),
  ]);
  const proof = local ?? shared;
  if (
    !proof ||
    (local && shared) ||
    proof.state !== 'reserved' ||
    proof.expiresAt <= ctx.clock.now()
  )
    throw presentationChanged();
  if (local)
    return {
      proof: local,
      table: 'scan_presentations',
      checks: (now: number) => presentationChecks(actor, local, now),
      consume: (g: Grant, now: number, won: GrantCond[]) => consumePresentation(g, local, now, won),
    };
  if (!shared) throw presentationChanged();
  return {
    proof: shared,
    table: 'shared_sun_verdicts',
    checks: (now: number) => sharedVerdictChecks(shared, now),
    consume: (g: Grant, now: number, won: GrantCond[]) => consumeVerdict(g, shared, now, won),
  };
}
