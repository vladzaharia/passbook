import type { AppliedType } from '../../../shared/contracts/scan-device-type.ts';

/** The applied answer the server has not confirmed yet; the kiosk heartbeat carries it too. */
export const PENDING_KEY = 'passbook.scan.applied';

export function pendingApplied(
  store: Pick<Storage, 'getItem'> = sessionStorage,
): AppliedType | undefined {
  try {
    const raw = store.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as AppliedType) : undefined;
  } catch {
    return undefined;
  }
}

export function clearPendingApplied(store: Pick<Storage, 'removeItem'> = sessionStorage): void {
  try {
    store.removeItem(PENDING_KEY);
  } catch {
    // Storage blocked: the next switch reports again.
  }
}
