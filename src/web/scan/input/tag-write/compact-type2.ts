import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import type { TagWriteStarted } from '../../../../shared/contracts/nfc-tag-writes.ts';
import {
  TYPE2_CHIPS,
  type2ChipFromVersion,
} from '../../../../shared/contracts/reader-allow-write.ts';
import { hexToBytes, parseTagRecord, recordFromBase64Url } from '../../../../shared/tag-record.ts';
import {
  LINK_RECORD_BYTES,
  recordFits,
  type2UserBytes,
} from '../../../../shared/tag-record-fit.ts';
import { applyNdef } from '../reader/ndef.ts';
import { ndefTlv, uriRecord } from './ndef.ts';
import { hex, writeFrame } from './write-type2.ts';

type Chip = 'ntag213' | 'ntag215' | 'ntag216';
export type Relay = (frames: string[]) => Promise<string[] | null>;
const LOCK_PREFIX = [1, 3, 0xa0, 0x0c, 0x34];
const ccSize = { ntag213: 0x12, ntag215: 0x3e, ntag216: 0x6d };
const fail = () => new Error('TAG_READBACK_MISMATCH');

/** Read the entire user area, including unused pages. Each batch must answer in full. */
async function pages(chip: Chip, relay: Relay) {
  const last = TYPE2_CHIPS[chip].userLast;
  const frames: string[] = [];
  for (let i = 4; i <= last; i += 4) frames.push(`30${hex([Math.min(i, last - 3)])}`);
  const data: number[] = [];
  for (let i = 0; i < frames.length; i += 32) {
    const part = frames.slice(i, i + 32);
    const bytes = await relay(part);
    if (bytes?.length !== part.length || bytes.some((v) => !/^[\da-f]{32}$/i.test(v))) throw fail();
    for (const response of bytes) {
      // The final four-page read may overlap the preceding window.
      const start = data.length / 4 + 4;
      const overlap = Math.max(0, start - (last - 3));
      data.push(...hexToBytes(response).slice(overlap * 4));
    }
  }
  if (data.length !== type2UserBytes(chip)) throw fail();
  return data;
}

async function inspect(tag: TagRead, relay: Relay) {
  const version = await relay(['60']);
  const chip = type2ChipFromVersion(version?.[0] ?? '');
  if (chip !== 'ntag213' && chip !== 'ntag215' && chip !== 'ntag216') throw fail();
  if (tag.chip?.toLowerCase().replace(' ', '') !== chip || tag.uid?.length !== 14) throw fail();
  const control = await relay(['3000', `30${hex([TYPE2_CHIPS[chip].userLast + 1])}`]);
  if (control?.length !== 2 || control.some((v) => !/^[\da-f]{32}$/i.test(v))) throw fail();
  const [head, locks] = control;
  if (!head || !locks) throw fail();
  const bytes = hexToBytes(head);
  const uid = hex([...bytes.slice(0, 3), ...bytes.slice(4, 8)]);
  const tail = hexToBytes(locks);
  if (
    uid !== tag.uid.toUpperCase() ||
    bytes[10] ||
    bytes[11] ||
    hex([...bytes.slice(12)]) !== hex([0xe1, 0x10, ccSize[chip], 0]) ||
    tail.slice(0, 3).some((v) => v !== 0) ||
    tail[7] !== 0xff ||
    tail[8] !== 0
  )
    throw fail();
  return { chip, data: await pages(chip, relay) };
}

export function planCompact(chip: Chip, data: number[], image: TagWriteStarted) {
  const { payload, record } = image;
  if (
    !payload ||
    !record ||
    image.lock !== 'none' ||
    image.tier !== 'basic' ||
    image.password ||
    !/^https:\/\/passbook\.mobile\/t\/[A-Za-z0-9_-]{22}$/.test(payload.value)
  )
    throw fail();
  const bytes = recordFromBase64Url(record.bytes);
  const { entries } = parseTagRecord(bytes);
  const prefix = chip === 'ntag213' ? LOCK_PREFIX : [];
  const layout = {
    chip,
    linkBytes: LINK_RECORD_BYTES,
    preservedBytes: prefix.length,
    availableBytes: ccSize[chip] * 8,
  };
  if (!recordFits(layout, entries.length) || data.length !== type2UserBytes(chip)) throw fail();
  const old = data.slice(prefix.length);
  if (
    hex(data.slice(0, prefix.length)) !== hex(prefix) ||
    !(
      old.every((b) => b === 0) ||
      (hex(old.slice(0, 3)) === '0300FE' && old.slice(3).every((b) => b === 0))
    )
  )
    throw fail();
  const tlv = ndefTlv([uriRecord(payload.value), { tnf: 5, type: [], payload: [...bytes] }]);
  const want = [...prefix, ...tlv];
  const page = 4 + Math.floor(prefix.length / 4);
  const offset = (page - 4) * 4;
  const empty = [...prefix.slice(offset), 3, 0, 0xfe].slice(0, 4);
  while (empty.length < 4) empty.push(0);
  while (want.length < data.length) want.push(0);
  const frames = [writeFrame(page, empty)];
  for (let i = offset + 4; i < prefix.length + tlv.length; i += 4)
    frames.push(writeFrame(4 + i / 4, want.slice(i, i + 4)));
  frames.push(writeFrame(page, want.slice(offset, offset + 4)));
  return { frames, want, offset: prefix.length };
}

export async function programCompact(
  tag: TagRead,
  image: TagWriteStarted,
  relay: Relay,
): Promise<TagRead> {
  const { chip, data } = await inspect(tag, relay);
  const { frames, want, offset } = planCompact(chip, data, image);
  for (let i = 0; i < frames.length; i += 32) {
    const batch = frames.slice(i, i + 32);
    const result = await relay(batch);
    if (result?.length !== batch.length || result.some((v) => v.toUpperCase() !== '0A'))
      throw fail();
  }
  const after = await inspect(tag, relay);
  if (after.chip !== chip || hex(after.data) !== hex(want)) throw fail();
  const read: TagRead = { ...tag };
  applyNdef(
    read,
    Uint8Array.from(after.data.slice(offset + 2, offset + 2 + (after.data[offset + 1] ?? 0))),
    true,
  );
  if (
    read.incomplete ||
    read.ndef?.value !== image.payload?.value ||
    read.record?.state !== 'present' ||
    read.record.bytes !== image.record?.bytes
  )
    throw fail();
  return read;
}
