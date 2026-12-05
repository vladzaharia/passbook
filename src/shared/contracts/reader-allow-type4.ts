/**
 * The Type 4 half of the `write` allow-list: ISO `00 D6` update binary is allowed only on the NDEF file, and
 * only after this exact sequence on the same card session, each step answered `9000`:
 * select the NDEF application (`00 A4 04 00 07 D2760000850101`), select the capability container (`E103`),
 * read it (`00 B0`), then select the NDEF file whose id the CC names. Any other select, or any non-`9000`
 * answer to a select, a read or an update, clears the state. The CC must grant write access (`00`); an update must fit
 * the file (`offset + Lc <= max NDEF size`) and the card's `MLc`.
 *
 * The gate also carries `secure`, true until the card start probe shows a tag that is not an NXP DESFire family
 * chip (NTAG 424 DNA, DESFire EV1/2/3): native sends GetVersion (`90 60 00 00 00`) once per card and passes the answer
 * to `type4Probe`. The answer's first byte (vendor) is 04 for the whole family, or there is no answer at all (a
 * lost or timed out probe): the gate stays `secure` and `type4WriteOk` refuses, so a Basic write never reaches a
 * Secure tag. A Type 2 tag never reaches this gate.
 *
 * The native layer keeps one `Type4Gate` per card session and calls `type4Observe` after every exchange.
 * Swift and Java run the sequence vectors in `test/vectors/reader-allow-list.json`.
 */
export const NDEF_AID = 'D2760000850101';
const CC_FILE = 0xe103;

export interface Type4Gate {
  aid: boolean;
  selected: 'none' | 'cc' | 'ndef';
  cc: { mlc: number; fileId: number; max: number; write: number } | null;
  /** True until `type4Probe` cleared the card; every reset of the sequence keeps it. */
  secure: boolean;
}
export const type4GateNew = (): Type4Gate => ({
  aid: false,
  selected: 'none',
  cc: null,
  secure: true,
});
const reset = (g: Type4Gate): Type4Gate => ({ ...type4GateNew(), secure: g.secure });

const bytes = (hex: string): number[] | null =>
  /^(?:[0-9a-fA-F]{2})+$/.test(hex)
    ? (hex.match(/../g) ?? []).map((b) => Number.parseInt(b, 16))
    : null;
const word = (b: number[], i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);

/** Capability container to the NDEF file control TLV: `04 06 fileId maxSize read write`. */
function parseCc(b: number[]): Type4Gate['cc'] {
  if (b.length < 15 || b[7] !== 0x04 || b[8] !== 0x06) return null;
  return { mlc: word(b, 5), fileId: word(b, 9), max: word(b, 11), write: b[14] ?? 0xff };
}

/**
 * The gate after the card start GetVersion probe. `resp` is the card's answer with its status word, or empty when
 * the exchange threw or timed out. Vendor 04 (any type), any answer whose SW1 is 91 except a 9-byte version frame ending AF, or no usable answer is `secure`; any other answer clears it.
 */
export function type4Probe(g: Type4Gate, resp: string): Type4Gate {
  const r = bytes(resp);
  const secure =
    r === null ||
    r.length < 2 ||
    (r.length >= 3 && r[0] === 0x04) ||
    (r[r.length - 2] === 0x91 && !(r.length === 9 && r[8] === 0xaf));
  return { ...g, secure };
}

/** The gate after one exchange. `resp` is the card's answer with the status word. */
export function type4Observe(g: Type4Gate, apdu: string, resp: string): Type4Gate {
  const a = bytes(apdu);
  const r = bytes(resp);
  if (!a || a.length < 4) return g;
  const ok = r !== null && r.length >= 2 && word(r, r.length - 2) === 0x9000;
  const [cla, ins, p1] = a as [number, number, number];
  if (cla !== 0x00 || (ins !== 0xa4 && ins !== 0xb0 && ins !== 0xd6)) return g;
  if (ins === 0xb0) {
    if (!ok || (p1 & 0x80) !== 0) return reset(g);
    if (g.selected === 'cc' && r && p1 === 0 && (a[3] ?? 0) === 0)
      return { ...g, cc: parseCc(r.slice(0, -2)) ?? g.cc };
    return g;
  }
  if (!ok || ins === 0xd6) return ok ? g : reset(g);
  const data = a.slice(5, 5 + (a[4] ?? 0));
  const hexData = data
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  if (p1 === 0x04 && hexData === NDEF_AID)
    return { aid: true, selected: 'none', cc: null, secure: g.secure };
  if (p1 === 0x00 && g.aid && data.length === 2) {
    const id = word(data, 0);
    if (id === CC_FILE) return { ...g, selected: 'cc' };
    if (g.cc && id === g.cc.fileId) return { ...g, selected: 'ndef' };
  }
  return reset(g);
}

/** `00 D6 P1 P2 Lc data` on the selected NDEF file; P1 bit 8 (short file id) and trailing bytes are refused. */
export function type4WriteOk(g: Type4Gate, b: number[]): boolean {
  const [cla, ins, p1, p2, lc] = b as [number, number, number, number, number | undefined];
  if (
    g.secure ||
    cla !== 0x00 ||
    ins !== 0xd6 ||
    g.selected !== 'ndef' ||
    !g.cc ||
    g.cc.write !== 0
  )
    return false;
  if ((p1 & 0x80) !== 0 || lc === undefined || lc === 0 || b.length !== 5 + lc) return false;
  return lc <= g.cc.mlc && ((p1 << 8) | p2) + lc <= g.cc.max;
}
