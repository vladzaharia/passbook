import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import {
  TYPE2_CHIPS,
  type Type2Chip,
  type Type2ChipRow,
  type2ChipFromVersion,
} from '../../../../shared/contracts/reader-allow-write.ts';
import { CARD_NAME } from './atr.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';
import { applyNdef, NDEF_MAX_BYTES } from './ndef.ts';

const CHIP_NAME: Record<string, string> = {
  ntag213: 'NTAG213',
  ntag215: 'NTAG215',
  ntag216: 'NTAG216',
  mf0ul11: 'Ultralight EV1',
  mf0ul21: 'Ultralight EV1',
  mf0ulc: 'Ultralight C',
};

type PageReader = (n: number) => Promise<Uint8Array | null>;

/**
 * Type 2 into `tag`: page 0 (static lock bytes, the CC), the NDEF TLV from page 4, then `GET_VERSION` for the
 * chip, which a plain Ultralight NAKs, so it goes last, then the page with the dynamic lock bytes and config.
 * Whatever was read stays on `tag` if the card leaves.
 */
export async function readType2(
  card: CardSession,
  cardName: number | undefined,
  tag: TagRead,
  capture = false,
): Promise<void> {
  const passThrough = card.passThrough ?? true;
  let viaPass = false;
  const page: PageReader = async (n) => {
    const hex = n.toString(16).padStart(2, '0');
    if (!viaPass) {
      const r = await send(card, `FFB000${hex}10`);
      if (ok(r) && r.data.length === 16) return r.data;
      if (r.sw !== 0x6a81 || !passThrough) return null;
      viaPass = true;
    }
    const r = await send(card, `FF0000000230${hex}`);
    return ok(r) && r.data.length === 16 ? r.data : null;
  };

  const head = await page(0);
  if (!head) {
    tag.incomplete = true;
    return;
  }
  const cc = head.subarray(12, 16);
  const formatted = cc[0] === 0xe1;
  if (formatted) {
    const area = (cc[2] ?? 0) * 8;
    tag.capacity = Math.max(0, area - (area - 3 > 254 ? 5 : 3));
    const found = await readTlv(page, area);
    if (found === 'bad') tag.incomplete = true;
    else if (found) applyNdef(tag, found, capture);
    if (capture && tag.incomplete && !tag.record)
      tag.record = { location: 'type2', state: 'truncated' };
  }

  const chip = await chipOf(card, cardName, passThrough);
  tag.chip = CHIP_NAME[chip] ?? 'unknown';
  if (!formatted) return;
  const dynamic = await lockEvidence(page, chip);
  const staticLocked = ((head[10] ?? 0) & 0xf0) !== 0 || (head[11] ?? 0) !== 0;
  const locked = (cc[3] ?? 0) !== 0 || staticLocked || dynamic.locked;
  if (locked || dynamic.complete) {
    tag.locked = locked;
    tag.ndefWritable = !locked;
  }
}

async function chipOf(
  card: CardSession,
  cardName: number | undefined,
  passThrough: boolean,
): Promise<Type2Chip> {
  if (cardName === CARD_NAME.ultralightC) return 'mf0ulc';
  if (cardName !== CARD_NAME.ultralight || !passThrough) return 'unknown';
  const r = await send(card, 'FF0000000160');
  return ok(r) ? type2ChipFromVersion(toHex(r.data)) : 'unknown';
}

/**
 * The chip's dynamic lock bytes and AUTH0 from one page read: the lock page, then CFG0, follow each other on
 * NTAG and MF0UL21; the MF0UL11 has CFG0 alone; Ultralight C has lock bytes but its AUTH0 is not read, so
 * it never proves a tag is unlocked.
 */
async function lockEvidence(
  page: PageReader,
  chip: Type2Chip,
): Promise<{ locked: boolean; complete: boolean }> {
  const row: Type2ChipRow | undefined = chip === 'unknown' ? undefined : TYPE2_CHIPS[chip];
  const at = row?.lock ?? row?.cfg?.cfg0;
  const d = at === undefined ? null : await page(at);
  if (!row || !d) return { locked: false, complete: false };
  const dynamic = row.lock !== undefined && ((d[0] ?? 0) | (d[1] ?? 0) | (d[2] ?? 0)) !== 0;
  if (!row.cfg) return { locked: dynamic, complete: false };
  const cfg0 = row.lock !== undefined ? 4 : 0;
  const authLocked = (d[cfg0 + 3] ?? 0xff) <= 0x04;
  return { locked: dynamic || authLocked, complete: true };
}

/**
 * The NDEF message of the first NDEF TLV; `undefined` when the tag has none (terminator, or a zero length);
 * `bad` when the read failed, the length runs past the data area or is over 1024 bytes.
 */
async function readTlv(page: PageReader, area: number): Promise<Uint8Array | 'bad' | undefined> {
  const buf: number[] = [];
  const ensure = async (n: number): Promise<boolean> => {
    if (n > area) return false;
    while (buf.length < n) {
      const data = await page(4 + buf.length / 4);
      if (!data) return false;
      buf.push(...data);
    }
    return true;
  };
  let pos = 0;
  while (pos < area) {
    if (!(await ensure(pos + 1))) return 'bad';
    const tag = buf[pos] ?? 0;
    if (tag === 0x00) {
      pos += 1;
      continue;
    }
    if (tag === 0xfe) return undefined;
    if (!(await ensure(pos + 2))) return 'bad';
    let len = buf[pos + 1] ?? 0;
    let hdr = 2;
    if (len === 0xff) {
      if (!(await ensure(pos + 4))) return 'bad';
      len = ((buf[pos + 2] ?? 0) << 8) | (buf[pos + 3] ?? 0);
      hdr = 4;
    }
    if (tag === 0x03) {
      if (len === 0) return undefined;
      if (len > NDEF_MAX_BYTES || !(await ensure(pos + hdr + len))) return 'bad';
      return Uint8Array.from(buf.slice(pos + hdr, pos + hdr + len));
    }
    pos += hdr + len;
  }
  return undefined;
}
