import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import {
  TYPE2_CHIPS,
  type Type2Chip,
  type Type2ChipRow,
  type2ChipFromVersion,
} from '../../../../shared/contracts/reader-allow-write.ts';
import { CARD_NAME } from './atr.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';
import { firstNdefRecord, NDEF_MAX_BYTES } from './ndef.ts';
import { ReaderError } from './reader-error.ts';

const CHIP_NAME: Record<string, string> = {
  ntag213: 'NTAG213',
  ntag215: 'NTAG215',
  ntag216: 'NTAG216',
  mf0ul11: 'Ultralight EV1',
  mf0ul21: 'Ultralight EV1',
  mf0ulc: 'Ultralight C',
};

type Type2Facts = Pick<TagRead, 'chip' | 'ndef' | 'ndefWritable' | 'capacity' | 'locked'>;

/** Type 2: GET_VERSION for the chip, the CC for capacity and write access, lock bits, then the NDEF TLV from page 4. */
export async function readType2(
  card: CardSession,
  cardName: number | undefined,
): Promise<Type2Facts> {
  const passThrough = card.passThrough ?? true;
  let viaPass = false;
  const page = async (n: number): Promise<Uint8Array | null> => {
    if (!viaPass) {
      const r = await send(card, `FFB000${n.toString(16).padStart(2, '0')}10`);
      if (ok(r) && r.data.length === 16) return r.data;
      if (r.sw !== 0x6a81) return null;
      if (!passThrough) throw new ReaderError('READER_UNSUPPORTED');
      viaPass = true;
    }
    const r = await send(card, `FF0000000230${n.toString(16).padStart(2, '0')}`);
    return ok(r) && r.data.length === 16 ? r.data : null;
  };

  const head = await page(0);
  if (!head) return {};
  const chip = await chipOf(card, cardName, passThrough);
  const facts: Type2Facts = {
    chip: chip === 'unknown' ? 'unknown' : (CHIP_NAME[chip] ?? 'unknown'),
  };
  const cc = head.subarray(12, 16);
  if (cc[0] !== 0xe1) return facts;

  const staticLocked = ((head[10] ?? 0) & 0xf0) !== 0 || (head[11] ?? 0) !== 0;
  const row: Type2ChipRow | undefined = chip === 'unknown' ? undefined : TYPE2_CHIPS[chip];
  const cfg = row?.cfg;
  const config = cfg ? await page(cfg.cfg0) : null;
  const authLocked = config !== null && (config[3] ?? 0xff) <= 0x04;
  const locked = (cc[3] ?? 0) !== 0 || staticLocked || authLocked;
  facts.capacity = (cc[2] ?? 0) * 8;
  facts.locked = locked;
  facts.ndefWritable = !locked;
  const readProtected = authLocked && ((config?.[4] ?? 0) & 0x80) !== 0;
  if (!readProtected) {
    const message = await readTlv(page, facts.capacity);
    const ndef = message && message.length <= NDEF_MAX_BYTES ? firstNdefRecord(message) : undefined;
    if (ndef) facts.ndef = ndef;
  }
  return facts;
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

/** The NDEF message of the first NDEF TLV, or undefined (none, empty, malformed or past the data area). */
async function readTlv(
  page: (n: number) => Promise<Uint8Array | null>,
  area: number,
): Promise<Uint8Array | undefined> {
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
    if (!(await ensure(pos + 1))) return undefined;
    const tag = buf[pos] ?? 0;
    if (tag === 0x00) {
      pos += 1;
      continue;
    }
    if (tag === 0xfe || !(await ensure(pos + 2))) return undefined;
    let len = buf[pos + 1] ?? 0;
    let hdr = 2;
    if (len === 0xff) {
      if (!(await ensure(pos + 4))) return undefined;
      len = ((buf[pos + 2] ?? 0) << 8) | (buf[pos + 3] ?? 0);
      hdr = 4;
    }
    if (tag === 0x03) {
      if (len === 0 || len > NDEF_MAX_BYTES || !(await ensure(pos + hdr + len))) return undefined;
      return Uint8Array.from(buf.slice(pos + hdr, pos + hdr + len));
    }
    pos += hdr + len;
  }
  return undefined;
}
