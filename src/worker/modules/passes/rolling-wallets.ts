import type { z } from 'zod';
import type { RollingWalletStateSchema } from '../../../shared/contracts/rolling-wallets.ts';
import { periodFor } from '../../../shared/rolling-code.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { unacknowledgedBadgeMove } from '../apple/repo-takeover.ts';

type WalletState = z.infer<typeof RollingWalletStateSchema>;
type Interval = WalletState['intervalS'];

/**
 * What each wallet does with the pass's rolling code, for the pass detail routes (bl15 §6). Null when the
 * pass does not roll. Reads state only: no seed, key, step or code is touched.
 */
export async function rollingWalletState(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<WalletState | null> {
  const db = ctx.env.DB;
  const roll = await first<{ interval_s: number }>(
    db,
    'SELECT interval_s FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [pass.id, pass.orgId],
  );
  if (!roll) return null;
  const google = await first<{ saved: number; held: number }>(
    db,
    `SELECT COALESCE(MAX(i.saved_at IS NOT NULL
        AND (i.holder_removed_at IS NULL OR i.holder_removed_at < i.saved_at)), 0) AS saved,
      COALESCE(MAX(h.held_at IS NOT NULL), 0) AS held
    FROM wallet_provider_instances i
    LEFT JOIN wallet_google_badge_saves h ON h.instance_id = i.id
    WHERE i.pass_id = ? AND i.org_id = ? AND i.provider = 'google' AND i.retirement_requested_at IS NULL`,
    [pass.id, pass.orgId],
  );
  // Apple refreshes every registered device on the schedule BL14 keeps in `pass_rolling_state`.
  const apple = await first<{ devices: number }>(
    db,
    'SELECT COUNT(*) AS devices FROM registrations WHERE pass_id = ?',
    [pass.id],
  );
  const moved = (await unacknowledgedBadgeMove(db, pass.orgId, pass.id)) !== null;
  const held = google?.held === 1;
  const refreshing = (apple?.devices ?? 0) > 0;
  return {
    intervalS: roll.interval_s as Interval,
    wallets: [
      {
        wallet: 'google',
        cadenceS: periodFor('G', roll.interval_s),
        state: held ? 'held' : google?.saved === 1 ? 'rotating' : 'not_saved',
        binding: held ? 'second_save' : null,
      },
      {
        wallet: 'apple',
        cadenceS: periodFor('A', roll.interval_s),
        state: refreshing ? 'refreshing' : 'not_saved',
        binding: moved ? 'moved' : null,
      },
      { wallet: 'samsung', cadenceS: null, state: 'off', binding: null },
    ],
  };
}
