import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { openSealer, type Sealer } from '../offline/seal.ts';

export type LiveSealer = Sealer & { refresh(session: ScanSession): Promise<void> };

/**
 * The sealer for the session's current seal key: `refresh` reopens it when the key id appears or
 * changes. With no key `seal` throws, which every store treats as a refusal to persist.
 */
export async function createLiveSealer(first: ScanSession): Promise<LiveSealer> {
  let kid: string | undefined;
  let current: Sealer | null = null;
  const live: LiveSealer = {
    async refresh(session) {
      const next = session.offlineSeal?.kid;
      if (next === kid && (current !== null || next === undefined)) return;
      kid = next;
      current = await openSealer(session);
    },
    async seal(text, aad) {
      if (!current) throw new Error('No seal key');
      return current.seal(text, aad);
    },
  };
  await live.refresh(first);
  return live;
}
