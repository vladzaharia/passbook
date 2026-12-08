import { quadText } from '../../../shared/quad-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadOf } from './derive.ts';
import { liveGuestRow } from './repo-guest.ts';

/** `XXXX XXXX` of a pass's live guest code, derived at emit; null when the pass has none. */
export async function guestTextOfPass(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string },
): Promise<string | null> {
  const row = await liveGuestRow(ctx.env.DB, pass.orgId, pass.id);
  if (!row) return null;
  return quadText(
    await quadOf(ctx.env, {
      source: 'guest',
      orgId: pass.orgId,
      mode: row.mode,
      fullKey: pass.id,
      gen: row.gen,
      salt: row.salt,
      keyVersion: row.keyVersion,
    }),
  );
}
