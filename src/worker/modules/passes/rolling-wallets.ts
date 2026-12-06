import type { z } from 'zod';
import type { RollingWalletStateSchema } from '../../../shared/contracts/rolling-wallets.ts';
import { periodFor } from '../../../shared/rolling-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { unacknowledgedBadgeMove } from '../apple/repo-takeover.ts';
import { appleDeviceCount, googleWalletRead, rollingIntervalOf } from './repo-rolling-wallets.ts';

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
  const intervalS = await rollingIntervalOf(db, pass);
  if (intervalS === null) return null;
  const google = await googleWalletRead(db, pass);
  // `registrations` is the truth for "saved" on Apple: BL14's `pass_rolling_state` only schedules the refresh.
  const devices = await appleDeviceCount(db, pass);
  const moved = (await unacknowledgedBadgeMove(db, pass.orgId, pass.id)) !== null;
  const held = google.held;
  const refreshing = devices > 0;
  return {
    intervalS: intervalS as Interval,
    wallets: [
      {
        wallet: 'google',
        cadenceS: periodFor('G', intervalS),
        state: held ? 'held' : google.saved ? 'rotating' : 'not_saved',
        binding: held ? 'second_save' : null,
      },
      {
        wallet: 'apple',
        cadenceS: periodFor('A', intervalS),
        state: refreshing ? 'refreshing' : 'not_saved',
        binding: moved ? 'moved' : null,
      },
      { wallet: 'samsung', cadenceS: null, state: 'off', binding: null },
    ],
  };
}
