import { describe, expect, it } from 'vitest';
import {
  buildNdefForChip,
  ndefMessage,
  ndefTlv,
  tagLinkUri,
  type2UserBytes,
  uriRecord,
} from './ndef.ts';

const hex = (b: number[]) =>
  b
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

describe('ndef', () => {
  it('encodes the tag link with the https:// prefix code, terminator included', () => {
    const uri = tagLinkUri('https://passbook.mobile/', 'abc');
    expect(uri).toBe('https://passbook.mobile/t/abc');
    expect(hex(ndefTlv([uriRecord(uri)]))).toBe(
      `031AD101165504${hex([...new TextEncoder().encode('passbook.mobile/t/abc')])}FE`,
    );
  });

  it('is 48 bytes for a 22 character ref', () => {
    expect(
      ndefTlv([uriRecord(tagLinkUri('https://passbook.mobile', 'a'.repeat(22)))]),
    ).toHaveLength(48);
  });

  it('marks MB on the first record and ME on the last, so a second record can follow', () => {
    const second = { tnf: 5, type: [], payload: [1, 2, 3] };
    const msg = ndefMessage([uriRecord('https://a.b'), second]);
    expect(msg[0]).toBe(0x91);
    expect(hex(msg.slice(-6))).toBe('550003010203');
  });

  it('uses the long record form from 256 payload bytes and the long TLV from 255 message bytes', () => {
    const big = uriRecord(`https://a.b/${'x'.repeat(260)}`);
    expect(ndefMessage([big])[0]).toBe(0xc1);
    expect(ndefTlv([big]).slice(0, 4)).toEqual([0x03, 0xff, 0x01, 0x10]);
  });

  it('keeps an unabbreviated prefix whole', () => {
    expect(uriRecord('x-app://a').payload[0]).toBe(0);
  });

  it('refuses a message over the chip user area or the CC limit', () => {
    const rec = [uriRecord(tagLinkUri('https://passbook.mobile', 'a'.repeat(22)))];
    expect(type2UserBytes('mf0ul11')).toBe(48);
    expect(buildNdefForChip('mf0ul11', rec).ok).toBe(true);
    expect(buildNdefForChip('mf0ul11', rec, 47)).toMatchObject({
      ok: false,
      reason: 'TOO_LARGE',
      need: 48,
      have: 47,
    });
  });
});
