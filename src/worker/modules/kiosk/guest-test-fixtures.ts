import type { Mode } from '../../../shared/contracts/common.ts';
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
  await swapGuestRow(kit.env.DB, old?.id ?? null, plan, kit.clock.now());
  return guestTextOfPlan(kit.ctx, plan);
}
