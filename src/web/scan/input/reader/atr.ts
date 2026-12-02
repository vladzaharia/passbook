import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';

export interface AtrInfo {
  tech: TagRead['tech'];
  /** Two-byte card name from the PC/SC part 3 ATR, when it has one. */
  cardName?: number;
}

const RID = [0xa0, 0x00, 0x00, 0x03, 0x06];

/** Standard byte of the PC/SC part 3 ATR: 14443A-3, 14443B-3, 15693-3, FeliCa. */
const STANDARD_TECH: Record<number, TagRead['tech']> = {
  3: 'a',
  6: 'b',
  7: 'b',
  11: 'v',
  17: 'f',
};

/**
 * ATR to technology. A PC/SC part 3 ATR names its standard; a part 4 ATS (`3B 8n 80 01`) is ISO-DEP.
 * Anything else is `unknown`.
 */
export function atrInfo(atr: Uint8Array): AtrInfo {
  const at = findRid(atr);
  if (at >= 0) {
    const tech = STANDARD_TECH[atr[at + RID.length] ?? -1] ?? 'unknown';
    const hi = atr[at + RID.length + 1];
    const lo = atr[at + RID.length + 2];
    return hi === undefined || lo === undefined ? { tech } : { tech, cardName: (hi << 8) | lo };
  }
  if (atr[0] === 0x3b && ((atr[1] ?? 0) & 0xf0) === 0x80 && atr[2] === 0x80 && atr[3] === 0x01)
    return { tech: 'isodep' };
  return { tech: 'unknown' };
}

function findRid(atr: Uint8Array): number {
  for (let i = 0; i + RID.length <= atr.length; i++)
    if (RID.every((b, j) => atr[i + j] === b)) return i;
  return -1;
}

/** Card names (PC/SC part 3 supplement) of the tags read as Type 2 or MIFARE Classic. */
export const CARD_NAME = { ultralight: 0x0003, ultralightC: 0x003a } as const;
export const CLASSIC_NAMES: Record<number, string> = {
  1: 'MIFARE Classic 1K',
  2: 'MIFARE Classic 4K',
  38: 'MIFARE Mini',
};
