import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import { type CardSession, ok, send } from './card-link.ts';
import { firstNdefRecord, NDEF_MAX_BYTES } from './ndef.ts';

type Type4Facts = Pick<TagRead, 'ndef' | 'ndefWritable' | 'capacity' | 'locked'>;

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** Type 4: NDEF application, then the CC, then the NDEF file named there (`NdefReader.readType4`). */
export async function readType4(card: CardSession): Promise<Type4Facts> {
  if (!ok(await send(card, '00A4040007D276000085010100'))) return {};
  if (!ok(await send(card, '00A4000C02E103'))) return {};
  const cc = await send(card, '00B000000F');
  const d = cc.data;
  // CCLEN(2) version(1) MLe(2) MLc(2), then the NDEF file control TLV: 04 06 fileId(2) maxSize(2) read write.
  if (!ok(cc) || d.length < 15 || d[7] !== 0x04 || d[8] !== 0x06) return {};
  const mle = Math.min(((d[3] ?? 0) << 8) | (d[4] ?? 0), 0xff);
  const fileId = hex2(d[9] ?? 0) + hex2(d[10] ?? 0);
  const max = ((d[11] ?? 0) << 8) | (d[12] ?? 0);
  const [read, write] = [d[13], d[14]];
  const facts: Type4Facts = {
    capacity: Math.max(0, max - 2),
    ndefWritable: write === 0x00,
    locked: write === 0xff,
  };
  if (read !== 0x00 || !ok(await send(card, `00A4000C02${fileId}`))) return facts;
  const nlenReply = await send(card, '00B0000002');
  if (!ok(nlenReply) || nlenReply.data.length !== 2) return facts;
  const nlen = ((nlenReply.data[0] ?? 0) << 8) | (nlenReply.data[1] ?? 0);
  if (nlen === 0 || nlen > NDEF_MAX_BYTES || nlen > max - 2) return facts;
  const chunk = mle > 0 ? mle : 0x0f;
  const msg: number[] = [];
  while (msg.length < nlen) {
    const at = 2 + msg.length;
    const le = Math.min(chunk, nlen - msg.length);
    const r = await send(card, `00B0${hex2(at >> 8)}${hex2(at & 0xff)}${hex2(le)}`);
    if (!ok(r) || r.data.length === 0) return facts;
    msg.push(...r.data);
  }
  const ndef = firstNdefRecord(Uint8Array.from(msg.slice(0, nlen)));
  return ndef ? { ...facts, ndef } : facts;
}
