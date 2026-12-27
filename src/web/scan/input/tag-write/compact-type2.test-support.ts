import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import type { TagWriteStarted } from '../../../../shared/contracts/nfc-tag-writes.ts';
import {
  ALG_P256,
  encodeTagRecord,
  hexToBytes,
  recordToBase64Url,
} from '../../../../shared/tag-record.ts';
import { hex } from './write-type2.ts';

export function image(
  n = 1,
  serial = 1,
  issued = 123 + (serial - 1) * 60,
  handle = '0123456789abcdef',
): TagWriteStarted {
  const bytes = encodeTagRecord(
    {
      alg: ALG_P256,
      kid: 1,
      issued,
      ttlHours: 1,
      serial,
      handle,
      entries: Array.from({ length: n }, (_, index) => ({
        catalog: 42,
        product: 1,
        unit: index + 1,
        startHours: 0,
        durationHours: 1,
      })),
    },
    new Uint8Array(64).fill(0x55),
  );
  return {
    id: 'hold',
    tier: 'basic',
    expiresAt: 100,
    lock: 'none',
    password: null,
    payload: {
      type: 'U',
      value:
        serial === 1
          ? 'https://passbook.mobile/t/abcdefghijklmnopqrstuv'
          : 'https://passbook.mobile/t/zyxwvutsrqponmlkjihgfe',
    },
    record: { id: 'a'.repeat(64), bytes: recordToBase64Url(bytes) },
  };
}

export const tag: TagRead = {
  uid: '04aabbccddeeff',
  type: 'type2',
  tech: 'a',
  source: 'native',
  chip: 'NTAG213',
};
export function card(chip: 'ntag213' | 'ntag215' = 'ntag213') {
  const small = chip === 'ntag213';
  const data = new Uint8Array(small ? 180 : 540);
  data.set(
    hexToBytes(
      small
        ? '04AABB00CCDDEEFF00000000E11012000103A00C340300FE'
        : '04AABB00CCDDEEFF00000000E1103E000300FE',
    ),
  );
  data[data.length - 13] = 0xff;
  const writes: string[] = [];
  const relay = async (frames: string[]) =>
    frames.map((frame) => {
      const bytes = hexToBytes(frame);
      if (frame === '60') return small ? '0004040201000F03' : '0004040201001103';
      const start = (bytes[1] ?? 0) * 4;
      if (bytes[0] === 0x30) return hex([...data.slice(start, start + 16)]);
      writes.push(frame);
      data.set(bytes.slice(2), start);
      return '0A';
    });
  return { data, writes, relay };
}
