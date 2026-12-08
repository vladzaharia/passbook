import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { liveGuestRow, swapGuestRow } from '../quad-codes/repo-guest.ts';
import { guestTextOfPlan, planGuestQuad } from '../quad-codes/service.ts';
import type { ScanKit } from '../scan/test-kit.ts';

/** Gives a pass a live guest row (replacing any) and returns its `XXXX XXXX` code. */
export async function mintGuest(
  kit: ScanKit,
  pass: { id: string; orgId: string; mode: Mode },
  expiresAt: number = kit.clock.now() + 3_600_000,
): Promise<string> {
  const old = await liveGuestRow(kit.env.DB, pass.orgId, pass.id);
  const plan = await planGuestQuad(kit.ctx, pass, expiresAt);
  const g = jobGrant(jobCtxOf(kit), {
    purpose: 'org_mode.job.kiosk.guest_mint',
    job: 'kiosk.guest_mint',
    orgId: pass.orgId,
    mode: pass.mode,
    tables: ['pass_quad_codes'],
  });
  swapGuestRow(g, old?.id ?? null, plan, kit.clock.now());
  await g.commit();
  return guestTextOfPlan(kit.ctx, plan);
}
