import type { RecordCapture, RecordLocation } from './contracts/tag-record-capture.ts';
import { recordToBase64Url, TagRecordError, tryParseTagRecord } from './tag-record.ts';
import { E105_BYTES, readE105 } from './tag-record-fit.ts';

function observe(bytes: Uint8Array, location: RecordLocation): RecordCapture {
  if (bytes.length < 1) return { location, state: 'truncated' };
  if (bytes[0] !== 0x11) return { location, state: 'unsupported' };
  if (!tryParseTagRecord(bytes)) return { location, state: 'malformed' };
  return { location, state: 'present', bytes: recordToBase64Url(bytes) };
}

/** The URI and the Unknown record share one Type 2 NDEF message. No second read. */
export function captureType2(message: Uint8Array): RecordCapture {
  const location = 'type2';
  const absent = { location, state: 'absent' } as const;
  if (!message.length) return absent;
  const first = message[0] ?? 0;
  if ((first & 0x80) === 0 || (first & 0x20) !== 0) return { location, state: 'malformed' };
  if (first !== 0x91 && first !== 0xd1) {
    return (first & 0x40) !== 0 && (first & 7) !== 5 ? absent : { location, state: 'unsupported' };
  }
  if (message.length < 4) return { location, state: 'truncated' };
  const end = 3 + (message[1] ?? 0) + (message[2] ?? 0);
  if (end > message.length) return { location, state: 'truncated' };
  if (first === 0xd1) return end === message.length ? absent : { location, state: 'malformed' };
  if (message[1] !== 1 || message[3] !== 0x55 || message[2] === 0)
    return { location, state: 'unsupported' };
  if (message.length < end + 3) return { location, state: 'truncated' };
  if (message[end] === 0x15) return { location, state: 'duplicate' };
  if (message[end] !== 0x55 || message[end + 1] !== 0) return { location, state: 'unsupported' };
  const length = message[end + 2] ?? 0;
  if (message.length < end + 3 + length) return { location, state: 'truncated' };
  if (message.length > end + 3 + length) return { location, state: 'duplicate' };
  return observe(message.subarray(end + 3), location);
}

/** Call only on a complete, explicitly requested E105 read, never on a slice of E104. */
export function captureE105(file: Uint8Array): RecordCapture {
  const location = 'e105';
  if (file.length !== E105_BYTES)
    return { location, state: file.length < E105_BYTES ? 'truncated' : 'malformed' };
  if (file.every((byte) => byte === 0)) return { location, state: 'absent' };
  if (file[0] !== 0x11) return { location, state: 'unsupported' };
  try {
    return observe(readE105(file), location);
  } catch (e) {
    if (e instanceof TagRecordError) return { location, state: 'malformed' };
    throw e;
  }
}
