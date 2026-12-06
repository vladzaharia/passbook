import type { z } from 'zod';
import type { KioskCodeSchema, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadRefsOf } from '../quad-codes/derive.ts';
import { livePassOfGuestRefs } from '../quad-codes/repo-guest.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type OrgCodeReservation, refundOrgCodeMiss, reserveOrgCodeMiss } from './code-caps.ts';
import {
  countKioskLookup,
  kioskLockState,
  refundKioskMiss,
  reserveKioskMiss,
  settleKioskMiss,
} from './device-lock.ts';
import { cancelAdmitOnAct, issueHandles } from './handles.ts';
import { admissibleOrNot, greetName, logCandidateFailure, serialTail } from './lookup.ts';
import { withFloor } from './lookup-floor.ts';
import { kioskSettingsOf, requireSelfCheckIn } from './lookup-gate.ts';
import { passRowsByIds } from './repo-lookup.ts';
import { refundSharedMiss, reserveSharedMiss } from './shared-miss.ts';

type View = z.infer<typeof KioskViewSchema>;
type Body = z.infer<typeof KioskCodeSchema>;

const SEE_DESK: View = { screen: 'see_desk' };
const LOCKED: View = { screen: 'locked' };

/** The pass a typed code opens, if it is live, active and one this kiosk's session lets in today. */
async function passOfCode(ctx: ServiceContext, actor: ScanActor, code: string) {
  const quad = normaliseQuadCode(code);
  if (quad === null) return null;
  const refs = await quadRefsOf(ctx.env, actor.orgId, actor.mode, quad);
  const id = await livePassOfGuestRefs(ctx.env.DB, actor.orgId, actor.mode, refs, ctx.clock.now());
  if (!id) return null;
  try {
    const [pass] = await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, [id]);
    if (pass?.status !== 'active' || pass.removedAt !== null) return null;
    return (await admissibleOrNot(ctx, actor, pass.id, false)) ? pass : null;
  } catch (error) {
    logCandidateFailure(ctx, actor, 'kiosk.code.candidate_failed', error);
    return null;
  }
}

/**
 * Code entry. A wrong code, one of another org or mode, an expired one and one the session refuses all
 * answer `see_desk`; a locked device or a spent org budget answers `locked`. Every outcome takes the floor.
 * A hit answers one row under a single-use `code` handle, which `confirm` spends.
 */
export function kioskCode(ctx: ServiceContext, actor: ScanActor, body: Body): Promise<View> {
  return withFloor(
    ctx,
    async () => {
      await requireSelfCheckIn(ctx, actor);
      await cancelAdmitOnAct(ctx, actor);
      if (!kioskSettingsOf(actor)?.entries.code) return SEE_DESK;
      const lock = await kioskLockState(ctx, actor);
      if (lock.state !== 'open') return LOCKED;
      await countKioskLookup(ctx, actor);
      const reserved = await reserveKioskMiss(ctx, actor);
      if (reserved.refused) return LOCKED;
      let org: OrgCodeReservation | null = null;
      let sharedAt = reserved.at;
      try {
        org = await reserveOrgCodeMiss(ctx, actor);
        if (org.refused) {
          await refundKioskMiss(ctx, actor, reserved.at);
          ctx.log.info('kiosk.code.refused', { orgId: actor.orgId, code: 'KIOSK_CODE_ORG_CAP' });
          return LOCKED;
        }
        sharedAt = await reserveSharedMiss(ctx, actor);
      } catch (error) {
        await refundKioskMiss(ctx, actor, reserved.at);
        if (org && !org.refused) await refundOrgCodeMiss(ctx, actor, org);
        throw error;
      }
      const pass = await passOfCode(ctx, actor, body.code);
      if (!pass) {
        await settleKioskMiss(ctx, actor, reserved.at);
        ctx.log.info('kiosk.code.miss', { orgId: actor.orgId, code: 'KIOSK_CODE_MISS' });
        return SEE_DESK;
      }
      await Promise.all([
        refundKioskMiss(ctx, actor, reserved.at),
        refundOrgCodeMiss(ctx, actor, org),
        refundSharedMiss(ctx, actor, sharedAt),
      ]);
      const [handle] = await issueHandles(ctx, actor, [{ passId: pass.id, purpose: 'code' }]);
      return {
        screen: 'choose',
        rows: [
          { handle: handle ?? '', firstName: greetName(pass), serialTail: serialTail(pass.serial) },
        ],
      };
    },
    () =>
      ctx.log.warn('kiosk.code.floor_overrun', {
        orgId: actor.orgId,
        code: 'KIOSK_CODE_FLOOR_OVERRUN',
      }),
  );
}
