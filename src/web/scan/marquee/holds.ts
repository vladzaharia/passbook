import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';

/** How long the Customer screen keeps each kind of row before it goes back to idle. Lobby keeps its own. */
export const CUSTOMER_HOLD_MS: Record<ScanLiveRow['kind'], number> = {
  ok: 4_000,
  heads_up: 6_000,
  refused: 6_000,
  ready: 60_000,
  undo: 2_400,
};
