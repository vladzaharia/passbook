import type { Type2Chip } from '../../../../shared/contracts/reader-allow-write.ts';
import { type2Row } from '../../../../shared/contracts/reader-allow-write.ts';
import { hex, knownChip } from './write-type2.ts';

/**
 * A small memory model of a Type 2 tag, for the vector generator and the tests: it answers the frames the
 * planners emit the way the datasheets say. Page 2 and 3, the dynamic lock page and the lock bits are OR-only;
 * the static lock bits stop writes to the pages they cover (page 3 included, at once); PWD reads as zero;
 * CFGLCK stops writes to CFG0 and CFG1; AUTH0 stops writes from its page up until a `1B` matched the stored
 * PWD (the session lasts for the sim's life); PACK reads as zero; `1B` answers PACK when the password matches. Dynamic lock bits over
 * user pages 16 and up are not modelled (no plan writes there after locking).
 */
export interface Type2Sim {
  mem: Map<number, number[]>;
  /** Hex answer (`0A` for an ACK, 16 bytes for a read, PACK for `1B`) or `null` for a NAK. */
  send: (frame: string) => Promise<string | null>;
}

const bytesOf = (h: string): number[] => (h.match(/../g) ?? []).map((b) => Number.parseInt(b, 16));

export function type2Sim(chip: Type2Chip, seed: Record<number, string> = {}): Type2Sim {
  const known = knownChip(chip);
  if (!known) throw new Error(`type2Sim: unknown chip ${chip}`);
  const row = type2Row(known);
  const last = row.cfg ? row.cfg.pack : 0x2b;
  const mem = new Map<number, number[]>();
  for (const [p, h] of Object.entries(seed)) mem.set(Number(p), bytesOf(h));
  let authed = false;
  const page = (p: number): number[] => mem.get(p) ?? [0, 0, 0, 0];
  const lockedByStatic = (p: number): boolean => {
    if (p < 3 || p > 15) return false;
    const s = page(2);
    return ((p < 8 ? (s[2] ?? 0) >> p : (s[3] ?? 0) >> (p - 8)) & 1) === 1;
  };
  const readPage = (p: number): number[] => {
    const q = p > last ? p - last - 1 : p;
    const v = page(q);
    if (row.cfg && (q === row.cfg.pwd || q === row.cfg.pack)) return [0, 0, 0, 0];
    if (row.cfg && q === row.lock) return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, 0xbd];
    return v;
  };
  const write = (p: number, d: number[]): boolean => {
    const old = page(p);
    const cfg = row.cfg;
    if (p < 2 || p > last) return false;
    // AUTH0: pages from it up need the password (no PROT-only reads modelled).
    const auth0 = cfg ? (mem.get(cfg.cfg0)?.[3] ?? 0xff) : 0xff;
    if (cfg && !authed && p >= 4 && p >= auth0) return false;
    if (p === 2)
      mem.set(2, [
        old[0] ?? 0,
        old[1] ?? 0,
        (old[2] ?? 0) | (d[2] ?? 0),
        (old[3] ?? 0) | (d[3] ?? 0),
      ]);
    else if (p === 3 || p === row.lock) {
      if (lockedByStatic(p)) return false;
      mem.set(
        p,
        old.map((b, i) => b | (d[i] ?? 0)),
      );
    } else if (cfg && (p === cfg.cfg0 || p === cfg.cfg1)) {
      if (((page(cfg.cfg1)[0] ?? 0) & 0x40) !== 0) return false;
      mem.set(p, d);
    } else {
      if (lockedByStatic(p)) return false;
      mem.set(p, d);
    }
    return true;
  };
  const send = async (frame: string): Promise<string | null> => {
    const b = bytesOf(frame);
    if (b[0] === 0xa2) return write(b[1] ?? -1, b.slice(2, 6)) ? '0A' : null;
    if (b[0] === 0x30) return hex([0, 1, 2, 3].flatMap((i) => readPage((b[1] ?? 0) + i)));
    if (b[0] === 0x1b && row.cfg) {
      const same = hex(page(row.cfg.pwd)) === hex(b.slice(1, 5));
      authed = authed || same;
      return same ? hex(page(row.cfg.pack).slice(0, 2)) : null;
    }
    return null;
  };
  return { mem, send };
}
