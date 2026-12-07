import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';

/** How long the Customer screen keeps each kind of row before it goes back to idle. Lobby keeps its own. */
export const CUSTOMER_HOLD_MS: Record<ScanLiveRow['kind'], number> = {
  ok: 4_000,
  heads_up: 6_000,
  refused: 6_000,
  ready: 60_000,
  undo: 2_400,
};

/**
 * How long a row stays up. With no display settings the screen keeps today's holds; with them, an
 * accepted entry holds for `dwell.okMs` and a desk call or hold for `dwell.seeDeskMs`, an absent
 * `dwell` meaning the shared defaults. A ready card and an undo keep their own times.
 */
export function holdMs(
  kind: ScanLiveRow['kind'],
  settings?: Pick<CustomerDisplaySettings, 'dwell'> | undefined,
): number {
  if (!settings) return CUSTOMER_HOLD_MS[kind];
  const defaults = customerDisplayDefaults().dwell;
  // The shared defaults always carry both; the types say optional, so today's hold is the last word.
  if (kind === 'ok') return settings.dwell?.okMs ?? defaults?.okMs ?? CUSTOMER_HOLD_MS.ok;
  if (kind === 'heads_up' || kind === 'refused')
    return settings.dwell?.seeDeskMs ?? defaults?.seeDeskMs ?? CUSTOMER_HOLD_MS[kind];
  return CUSTOMER_HOLD_MS[kind];
}
