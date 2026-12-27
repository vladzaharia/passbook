import { describe, expect, it, vi } from 'vitest';
import vectors from '../../../../../test/vectors/tag-record-read.json';
import { type TagRead, TagReadSchema } from '../../../../shared/contracts/nfc-tag-read.ts';
import { isApduAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { type CardSession, toBytes, toHex } from './card-link.ts';
import { applyNdef } from './ndef.ts';
import { readTag } from './read-tag.ts';

const id = '04010203040506';
const text = 'passbook.mobile/t/abc123?p=00112233445566778899aabbccddeeff&m=0011223344556677';
const ndef = toHex(
  Uint8Array.of(0xd1, 1, text.length + 1, 0x55, 4, ...new TextEncoder().encode(text)),
);
const qualified = { uid: id, host: 'passbook.mobile' };
const padded = vectors.find((v) => v.name === 'padded')!.hex;
function card(file: string, fail?: string, descriptor = '0506E10500800083') {
  let version = 0;
  let ef = '';
  const sent: string[] = [];
  function next(hex: string) {
    if (hex === 'FFCA000000') return `${id}9000`;
    if (hex === '9060000000') return '0404020000110391AF';
    if (hex === '90AF000000') return version++ === 0 ? '0404020000110391AF' : `${id}9100`;
    if (hex.startsWith('00A4')) {
      ef = hex.slice(-4);
      return '9000';
    }
    if (hex.startsWith('00B0')) {
      if (ef === 'E103')
        return hex === '00B0000F08' ? `${descriptor}9000` : '001720004000340406E104010000FF9000';
      const pos = Number.parseInt(hex.slice(4, 8), 16) * 2;
      const n = Number.parseInt(hex.slice(8, 10), 16) * 2;
      const data =
        ef === 'E105' ? file : `${(ndef.length / 2).toString(16).padStart(4, '0')}${ndef}`;
      return `${data.slice(pos, pos + n)}9000`;
    }
    return '6D00';
  }
  const done = vi.fn();
  const session: CardSession = {
    atr: toBytes('3B8180018080'),
    done,
    exchange: async (apdus) => {
      const hex = toHex(apdus[0]!);
      sent.push(hex);
      if (hex === fail) throw new Error('RF loss');
      return { responses: [toBytes(next(hex))] };
    },
  };
  return { session, sent, done };
}

describe('wired capture of a compact record', () => {
  it.each(vectors.filter((row) => row.location === 'type2'))(
    'reads the whole Type 2 message, $name',
    (row) => {
      const tag: TagRead = { uid: id, tech: 'a', type: 'type2', source: 'reader' };
      applyNdef(tag, toBytes(row.hex), true);
      expect(tag.record?.state).toBe(row.state);
      if (tag.record?.state === 'present') {
        expect(tag.ndef?.value).toBe('https://passbook.mobile/t/abcdefghijklmnopqrstuv');
        expect(
          toHex(
            Uint8Array.from(atob(tag.record.bytes.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
              c.charCodeAt(0),
            ),
          ).toLowerCase(),
        ).toBe(row.payload);
      }
      expect(TagReadSchema.safeParse(tag).success).toBe(true);
      const unnegotiated: TagRead = { uid: id, tech: 'a', type: 'type2', source: 'reader' };
      applyNdef(unnegotiated, toBytes(row.hex));
      if (row.state !== 'absent') expect(unnegotiated.incomplete).toBe(true);
    },
  );
  it('does not probe an ordinary ISO-DEP card for E105 or product information', async () => {
    const c = card(padded);
    expect(await readTag(c.session)).toMatchObject({ ndef: { type: 'U' } });
    expect(c.sent).not.toContain('00A4000C02E105');
    expect(c.sent).not.toContain('9060000000');
  });
  it.each(vectors.filter((row) => row.location === 'e105'))(
    'obtains one E104 and one bounded E105, $name',
    async (row) => {
      const c = card(row.hex);
      const tag = await readTag(c.session, { e105: { ...qualified, mode: 'combined' } });
      expect(tag.record?.state).toBe(row.state);
      expect(tag.ndef?.value).toBe(`https://${text}`);
      expect(TagReadSchema.safeParse(tag).success).toBe(true);
      expect(c.sent.filter((s) => s === '00A4000C02E104')).toHaveLength(1);
      expect(c.sent.slice(-3)).toEqual(['00A4000C02E105', '00B0000040', '00B0004040']);
      for (const frame of c.sent) {
        expect(
          isApduAllowed(frame, 'read', {
            passThrough: true,
            versionPending: frame === '90AF000000',
          }),
        ).toBe(true);
      }
      expect(c.done).toHaveBeenCalledOnce();
    },
  );
  it('refuses an unqualified UID, an unrelated URI or the factory file descriptor', async () => {
    for (const [uid, host, descriptor] of [
      ['04000000000000', qualified.host, '0506E10500800083'],
      [id, 'other.example', '0506E10500800083'],
      [id, qualified.host, '0506E10500808283'],
    ] as const) {
      const c = card(padded, undefined, descriptor);
      const tag = await readTag(c.session, { e105: { uid, host, mode: 'combined' } });
      expect(tag.incomplete).toBe(true);
      expect(c.sent).not.toContain('00A4000C02E105');
    }
  });
  it('skips the dynamic file in static-only mode and fails closed on a lost fragment', async () => {
    const c = card(padded);
    const tag = await readTag(c.session, { e105: { ...qualified, mode: 'static' } });
    expect(tag.record?.state).toBe('present');
    expect(tag.ndef).toBeUndefined();
    expect(c.sent).not.toContain('00A4000C02E104');
    for (const apdu of c.sent.slice(1)) {
      const lost = card(padded, apdu);
      expect(await readTag(lost.session, { e105: { ...qualified, mode: 'static' } })).toMatchObject(
        {
          incomplete: true,
          record: { state: 'truncated' },
        },
      );
      expect(lost.done).toHaveBeenCalledOnce();
    }
  });
});
