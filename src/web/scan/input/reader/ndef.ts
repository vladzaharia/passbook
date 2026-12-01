import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';

/** URI identifier codes (NFC Forum URI RTD), as `NdefReader.URI_PREFIX` in the Android app. */
const URI_PREFIX = [
  '',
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

export const NDEF_MAX_BYTES = 1024;

export type NdefRecord = NonNullable<TagRead['ndef']>;

/** First URI or Text record of an NDEF message; undefined when none, or when the message is malformed. */
export function firstNdefRecord(msg: Uint8Array): NdefRecord | undefined {
  let pos = 0;
  while (pos < msg.length) {
    const head = msg[pos++] ?? 0;
    if ((head & 0x20) !== 0) return undefined; // chunked records are not read
    const typeLen = msg[pos++];
    let payloadLen: number | undefined;
    if ((head & 0x10) !== 0) payloadLen = msg[pos++];
    else if (pos + 4 <= msg.length) {
      payloadLen = new DataView(msg.buffer, msg.byteOffset + pos, 4).getUint32(0);
      pos += 4;
    }
    const idLen = (head & 0x08) !== 0 ? msg[pos++] : 0;
    if (typeLen === undefined || payloadLen === undefined || idLen === undefined) return undefined;
    const typeAt = pos;
    pos += typeLen + idLen;
    if (pos + payloadLen > msg.length) return undefined;
    const payload = msg.subarray(pos, pos + payloadLen);
    pos += payloadLen;
    if ((head & 0x07) === 1 && typeLen === 1) {
      const kind = msg[typeAt];
      const value = kind === 0x55 ? uriOf(payload) : kind === 0x54 ? textOf(payload) : undefined;
      if (value) return { type: kind === 0x55 ? 'U' : 'T', value };
    }
    if ((head & 0x40) !== 0) return undefined;
  }
  return undefined;
}

function uriOf(payload: Uint8Array): string | undefined {
  const prefix = URI_PREFIX[payload[0] ?? 0];
  if (prefix === undefined || payload.length < 1) return undefined;
  const rest = decode(payload.subarray(1), 'utf-8');
  return rest === undefined ? undefined : prefix + rest;
}

function textOf(payload: Uint8Array): string | undefined {
  const status = payload[0];
  if (status === undefined) return undefined;
  const langLen = status & 0x3f;
  if (1 + langLen > payload.length) return undefined;
  return decode(payload.subarray(1 + langLen), (status & 0x80) !== 0 ? 'utf-16be' : 'utf-8');
}

function decode(bytes: Uint8Array, label: string): string | undefined {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
