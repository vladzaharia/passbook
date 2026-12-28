import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import { acceptsCapture, captureFailed } from '../../../../shared/contracts/tag-record-capture.ts';
import { captureType2 } from '../../../../shared/tag-record-capture.ts';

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

/** `record` is the message's first record when it is a URI or Text record; `malformed` when it cannot be read. */
export interface NdefResult {
  record?: NdefRecord;
  malformed?: true;
}

/**
 * The first record of an NDEF message. A first record that is not a well-known URI or Text record gives
 * neither field; a later one is never looked at. Chunked, truncated or undecodable gives `malformed`.
 */
export function firstNdefRecord(msg: Uint8Array): NdefResult {
  const head = msg[0];
  if (head === undefined || (head & 0x80) === 0 || (head & 0x20) !== 0) return { malformed: true };
  let pos = 1;
  const typeLen = msg[pos++];
  let payloadLen: number | undefined;
  if ((head & 0x10) !== 0) payloadLen = msg[pos++];
  else if (pos + 4 <= msg.length) {
    payloadLen = new DataView(msg.buffer, msg.byteOffset + pos, 4).getUint32(0);
    pos += 4;
  }
  const idLen = (head & 0x08) !== 0 ? msg[pos++] : 0;
  if (typeLen === undefined || payloadLen === undefined || idLen === undefined)
    return { malformed: true };
  const typeAt = pos;
  pos += typeLen + idLen;
  if (pos + payloadLen > msg.length) return { malformed: true };
  const kind = msg[typeAt];
  if ((head & 0x07) !== 1 || typeLen !== 1 || (kind !== 0x55 && kind !== 0x54)) return {};
  const payload = msg.subarray(pos, pos + payloadLen);
  const value = kind === 0x55 ? uriOf(payload) : textOf(payload);
  return value ? { record: { type: kind === 0x55 ? 'U' : 'T', value } } : { malformed: true };
}

/** Puts the first record on the read, or marks it `incomplete` when the message cannot be read. */
export function applyNdef(tag: TagRead, msg: Uint8Array, capture = false): void {
  const r = firstNdefRecord(msg);
  if (r.malformed) tag.incomplete = true;
  else if (r.record) tag.ndef = r.record;
  if (tag.type !== 'type2') return;
  const record = captureType2(msg);
  if (!capture) {
    // Ordinary unnegotiated multi-record tags can start with a foreign record.
    // A URI-led or binary envelope, though, must never lose evidence silently.
    const first = msg[0] ?? 0;
    if (
      record.state !== 'absent' &&
      ((first & 7) === 5 || r.record?.type === 'U' || first === 0x91)
    )
      tag.incomplete = true;
    return;
  }
  tag.record = record;
  if (captureFailed(record)) tag.incomplete = true;
  if (!acceptsCapture(tag)) {
    tag.record = { location: 'type2', state: 'malformed' };
    tag.incomplete = true;
  }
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
    return new TextDecoder(label, { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return undefined;
  }
}
