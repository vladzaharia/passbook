import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import { parseSunUrl } from '../../../../shared/nfc-sun-url.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';
import { applyNdef, NDEF_MAX_BYTES } from './ndef.ts';
import { type CaptureOptions, captureFile, failedCapture, identify424 } from './read-e105.ts';

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/**
 * Type 4 into `tag`: NDEF application, then the CC, then the NDEF file named there (`NdefReader.readType4`).
 * A card without the NDEF application is complete as it is; once the application answers, any later failure
 * leaves the read `incomplete`.
 */
export async function readType4(
  card: CardSession,
  tag: TagRead,
  mode?: CaptureOptions['e105'],
): Promise<void> {
  if (mode && !(await identify424(card, tag))) return failedCapture(tag, 'e105', 'unsupported');
  const app = await send(card, '00A4040007D276000085010100');
  if (!ok(app)) {
    if (mode) return failedCapture(tag, 'e105', 'unsupported');
    if (app.sw !== 0x6a82) tag.incomplete = true;
    return;
  }
  if (!(await readNdefFile(card, tag, mode))) {
    tag.incomplete = true;
    if (mode) failedCapture(tag, 'e105');
  }
}

/** False when the file could not be read through to the end. */
async function readNdefFile(
  card: CardSession,
  tag: TagRead,
  mode?: CaptureOptions['e105'],
): Promise<boolean> {
  if (!ok(await send(card, '00A4000C02E103'))) return false;
  const cc = await send(card, '00B000000F');
  const d = cc.data;
  // CCLEN(2) version(1) MLe(2) MLc(2), then the NDEF file control TLV: 04 06 fileId(2) maxSize(2) read write.
  if (!ok(cc) || d.length < 15 || d[7] !== 0x04 || d[8] !== 0x06) return false;
  const mle = Math.min(((d[3] ?? 0) << 8) | (d[4] ?? 0), 0xff);
  const fileId = hex2(d[9] ?? 0) + hex2(d[10] ?? 0);
  const max = ((d[11] ?? 0) << 8) | (d[12] ?? 0);
  if (mode) {
    if (
      d.length !== 15 ||
      d[0] !== 0 ||
      d[1] !== 23 ||
      d[2] !== 0x20 ||
      mle < 15 ||
      toHex(d.subarray(7)) !== '0406E104010000FF'
    )
      return false;
    const control = await send(card, '00B0000F08');
    if (!ok(control) || toHex(control.data) !== '0506E10500800083') {
      failedCapture(tag, 'e105', 'unsupported');
      return true;
    }
    if (mode.mode === 'static') {
      await captureFile(card, tag, mle);
      return true;
    }
  }
  const [read, write] = [d[13], d[14]];
  tag.capacity = Math.max(0, max - 2);
  // Only 00 (open) and FF (closed) say anything; other values are proprietary access, so nothing is claimed.
  if (write === 0x00 || write === 0xff) {
    tag.ndefWritable = write === 0x00;
    tag.locked = write === 0xff;
  }
  if (read !== 0x00 || !ok(await send(card, `00A4000C02${fileId}`))) return false;
  const nlenReply = await send(card, '00B0000002');
  if (!ok(nlenReply) || nlenReply.data.length !== 2) return false;
  const nlen = ((nlenReply.data[0] ?? 0) << 8) | (nlenReply.data[1] ?? 0);
  if (nlen > NDEF_MAX_BYTES || nlen > max - 2) return false;
  const chunk = mle > 0 ? mle : 0x0f;
  const msg: number[] = [];
  while (msg.length < nlen) {
    const at = 2 + msg.length;
    const le = Math.min(chunk, nlen - msg.length);
    const r = await send(card, `00B0${hex2(at >> 8)}${hex2(at & 0xff)}${hex2(le)}`);
    if (!ok(r) || r.data.length !== le) return false;
    msg.push(...r.data);
  }
  if (nlen > 0) applyNdef(tag, Uint8Array.from(msg.slice(0, nlen)));
  if (mode) {
    if (tag.incomplete || tag.ndef?.type !== 'U' || parseSunUrl(tag.ndef.value)?.host !== mode.host)
      return false;
    await captureFile(card, tag, mle);
  }
  return true;
}
