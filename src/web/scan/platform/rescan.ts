import type { createBus } from '../input/bus.ts';
import type { RawRead, ScanInput } from '../input/types.ts';
import type { Unsure } from '../machine/types.ts';
import { rosterHash } from '../offline/hash.ts';
import { HASHED } from '../offline/unsure-store.ts';
import { SCAN_TIMING } from '../timing.ts';

/**
 * A read after a reload may repeat a code whose sealed unsure row came back: it takes that row's
 * signature, so the machine reuses its key and the server sees one read.
 */
export function createRescan(unsure: () => readonly Unsure[], clock: { now(): number }) {
  const hashed = () => unsure().filter((u) => u.sig.startsWith(HASHED));
  // A matched signature stays in use after its row is answered and dropped, so the verdict's ignore
  // (filed under it) still catches the next frame of the same code.
  const matched = new Map<string, number>();
  const live = (sig: string) => (matched.get(sig) ?? 0) > clock.now();
  return {
    /** Stamps and dispatches the read itself when a returned row may match its code. */
    take(read: RawRead, bus: ReturnType<typeof createBus>): Promise<ScanInput> | null {
      for (const [sig, until] of matched) if (until <= clock.now()) matched.delete(sig);
      if (read.code === undefined || (hashed().length === 0 && matched.size === 0)) return null;
      return bus.emitMatching(read, (code) => this.match(code));
    },
    /** A read for the machine, past the idle checks: stamped when it matches, else as it came. */
    stamp(read: RawRead, bus: ReturnType<typeof createBus>): ScanInput | Promise<ScanInput> {
      return this.take(read, bus) ?? bus.emit(read);
    },
    async match(code: string): Promise<string | null> {
      const sig = `${HASHED}${await rosterHash(code)}`;
      if (!hashed().some((u) => u.sig === sig) && !live(sig)) return null;
      matched.set(sig, clock.now() + SCAN_TIMING.SAME_CODE_REFUSED_IGNORE);
      return sig;
    },
  };
}
