import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import { captureFailed } from '../../../../shared/contracts/tag-record-capture.ts';
import { captureE105 } from '../../../../shared/tag-record-capture.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';

export interface CaptureOptions {
  type2?: boolean;
  e105?: { mode: 'combined' | 'static'; uid: string; host: string };
}

// The caller has already negotiated keyless version continuation with this reader.
// Product identification is a routing hint. Only an issuer check can authenticate the evidence.
export async function identify424(card: CardSession, tag: TagRead): Promise<boolean> {
  if (tag.tech !== 'isodep' || tag.uidRandom || tag.uid?.length !== 14) return false;
  const hw = await send(card, '9060000000');
  const d = hw.data;
  if (
    hw.sw !== 0x91af ||
    d.length !== 7 ||
    d[0] !== 4 ||
    d[1] !== 4 ||
    (d[2] !== 2 && d[2] !== 8) ||
    d[5] !== 0x11
  )
    return false;
  const sw = await send(card, '90AF000000');
  if (sw.sw !== 0x91af || sw.data.length !== 7) return false;
  const prod = await send(card, '90AF000000');
  if (
    prod.sw !== 0x9100 ||
    prod.data.length < 7 ||
    toHex(prod.data.subarray(0, 7)) !== tag.uid.toUpperCase()
  )
    return false;
  tag.chip = 'NTAG 424 DNA';
  return true;
}
export function failedCapture(
  tag: TagRead,
  location: 'type2' | 'e105',
  state: 'truncated' | 'unsupported' | 'malformed' = 'truncated',
) {
  tag.incomplete = true;
  tag.record = { location, state };
}

// E104 must have been completed (or explicitly skipped) while the same card was held.
// Do not read its NLEN or dynamic URI again after selecting E105.
export async function captureFile(card: CardSession, tag: TagRead, mle: number): Promise<void> {
  if (!ok(await send(card, '00A4000C02E105'))) return failedCapture(tag, 'e105', 'unsupported');
  const raw = new Uint8Array(128);
  const chunk = Math.min(mle, 64);
  if (chunk < 8) return failedCapture(tag, 'e105', 'unsupported');
  for (let pos = 0; pos < raw.length; pos += chunk) {
    const count = Math.min(chunk, raw.length - pos);
    const frame = await send(card, toHex(Uint8Array.of(0, 0xb0, 0, pos, count)));
    if (!ok(frame) || frame.data.length !== count) return failedCapture(tag, 'e105');
    raw.set(frame.data, pos);
  }
  tag.record = captureE105(raw);
  if (captureFailed(tag.record)) tag.incomplete = true;
}
