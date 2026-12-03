import { TYPE2_CHIPS } from '../../../../shared/contracts/reader-allow-write.ts';

/** One NDEF record; `tnf` and `type` are raw so a later package can add a TNF 5 record after the link. */
export interface NdefRecord {
  tnf: number;
  type: number[];
  payload: number[];
}

export type KnownType2Chip = keyof typeof TYPE2_CHIPS;

/** NFC Forum URI Record Type Definition, abbreviation codes 0x01 to 0x23. */
const URI_PREFIXES = [
  'http://www.',
  'https://www.',
  'http://',
  'https://',
  'tel:',
  'mailto:',
  'ftp://anonymous:anonymous@',
  'ftp://ftp.',
  'ftps://',
  'sftp://',
  'smb://',
  'nfs://',
  'ftp://',
  'dav://',
  'news:',
  'telnet://',
  'imap:',
  'rtsp://',
  'urn:',
  'pop:',
  'sip:',
  'sips:',
  'tftp:',
  'btspp://',
  'btl2cap://',
  'btgoep://',
  'tcpobex://',
  'irdaobex://',
  'file://',
  'urn:epc:id:',
  'urn:epc:tag:',
  'urn:epc:pat:',
  'urn:epc:raw:',
  'urn:epc:',
  'urn:nfc:',
];

const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];

/** The tag link on the public base URL: `<base>/t/<ref>`. */
export const tagLinkUri = (base: string, ref: string): string =>
  `${base.replace(/\/+$/, '')}/t/${ref}`;

/** A well-known URI record (`U`), with the longest matching prefix abbreviated. */
export function uriRecord(uri: string): NdefRecord {
  let code = 0;
  let best = 0;
  URI_PREFIXES.forEach((p, i) => {
    if (uri.startsWith(p) && p.length > best) {
      best = p.length;
      code = i + 1;
    }
  });
  return { tnf: 0x01, type: [0x55], payload: [code, ...utf8(uri.slice(best))] };
}

/** An NDEF message: first record MB, last ME, short form when the payload is under 256 bytes. */
export function ndefMessage(records: NdefRecord[]): number[] {
  const out: number[] = [];
  records.forEach((r, i) => {
    const sr = r.payload.length < 256;
    const flags =
      (i === 0 ? 0x80 : 0) | (i === records.length - 1 ? 0x40 : 0) | (sr ? 0x10 : 0) | r.tnf;
    const n = r.payload.length;
    out.push(flags, r.type.length);
    if (sr) out.push(n);
    else out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
    out.push(...r.type, ...r.payload);
  });
  return out;
}

/** NDEF message TLV (`03`, 1 or 3 length bytes) followed by the terminator TLV (`FE`). */
export function ndefTlv(records: NdefRecord[]): number[] {
  const msg = ndefMessage(records);
  const len = msg.length < 255 ? [msg.length] : [0xff, msg.length >> 8, msg.length & 255];
  return [0x03, ...len, ...msg, 0xfe];
}

/** Bytes of user memory (pages 4 to the chip's last user page). */
export const type2UserBytes = (chip: KnownType2Chip): number =>
  (TYPE2_CHIPS[chip].userLast - 3) * 4;

export type NdefBuild =
  | { ok: true; bytes: number[] }
  | { ok: false; reason: 'TOO_LARGE'; need: number; have: number };

/** The TLV bytes for `records`, refused when they exceed the chip's user memory or `limit` bytes. */
export function buildNdefForChip(
  chip: KnownType2Chip,
  records: NdefRecord[],
  limit = Number.POSITIVE_INFINITY,
): NdefBuild {
  const bytes = ndefTlv(records);
  const have = Math.min(type2UserBytes(chip), limit);
  return bytes.length > have
    ? { ok: false, reason: 'TOO_LARGE', need: bytes.length, have }
    : { ok: true, bytes };
}
