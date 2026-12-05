import type { createBus } from '../input/bus.ts';
import type { RawRead, ScanInput } from '../input/types.ts';
import type { Unsure } from '../machine/types.ts';
import { rosterHash } from '../offline/hash.ts';
import { HASHED } from '../offline/unsure-store.ts';

/**
 * A read after a reload may repeat a code whose sealed unsure row came back: it takes that row's
 * signature, so the machine reuses its key and the server sees one read.
 */
export function createRescan(unsure: () => readonly Unsure[]) {
  const hashed = () => unsure().filter((u) => u.sig.startsWith(HASHED));
  return {
    /** Stamps and dispatches the read itself when a returned row may match its code. */
    take(read: RawRead, bus: ReturnType<typeof createBus>): Promise<ScanInput> | null {
      if (read.code === undefined || hashed().length === 0) return null;
      return bus.emitMatching(read, (code) => this.match(code));
    },
    async match(code: string): Promise<string | null> {
      const sig = `${HASHED}${await rosterHash(code)}`;
      return hashed().some((u) => u.sig === sig) ? sig : null;
    },
  };
}
