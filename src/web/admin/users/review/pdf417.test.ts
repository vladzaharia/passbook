import { describe, expect, it } from 'vitest';
import { observedBirthDate, observedDocument, pdf417BirthDate, pdf417Document } from './pdf417.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const digits = (value: number) => String(value).padStart(4, '0');
function document(date = '02292000', suffix = '') {
  const dl = `DLDAQSYNTHETIC\nDCSHOLDER\nDACUSER\nDADNONE\nDBD01012020\nDBB${date}\nDBA01012030\nDAJNE\nDCGUSA${suffix}\r`;
  const zn = 'ZNZNAUNAVL\r';
  return encode(
    `@\n\x1e\rANSI 636054110102DL0041${digits(dl.length)}ZN${digits(41 + dl.length)}${digits(zn.length)}${dl}${zn}`,
  );
}

describe('local PDF417 candidate extraction', () => {
  it('preserves the Nebraska 11/J01 calibration layout and checks calendar dates', () => {
    expect(pdf417BirthDate(document())).toBe('2000-02-29');
    expect(pdf417Document(document())).toMatchObject({
      fullName: 'USER HOLDER',
      issuingCountry: 'USA',
      expiryDate: '2030-01-01',
      fields: expect.arrayContaining([
        { code: 'ZNA', label: 'Commercial restrictions', value: 'UNAVL' },
      ]),
    });
    for (const date of ['02302000', '02291999', '01312000X', '00000000', '00012000'])
      expect(pdf417BirthDate(document(date))).toBeNull();
    expect(pdf417BirthDate(document('02292000', '\nDBB01011999'))).toBeNull();
    expect(pdf417BirthDate(document('02292000', '\nSIGABC'))).toBeNull();
    expect(pdf417BirthDate(document('02292000', '\nSCVDBB'))).toBeNull();
  });

  it('rejects ambiguous directories, malformed headers, bad bytes and extra documents', () => {
    const frame = document();
    for (const index of [
      1,
      2,
      3,
      10,
      15,
      17,
      19,
      21,
      23,
      26,
      29,
      32,
      39,
      40,
      41,
      frame.length - 1,
    ]) {
      const altered = frame.slice();
      altered[index] = 0xff;
      expect(pdf417BirthDate(altered), String(index)).toBeNull();
    }
    for (let length = 0; length < frame.length; length++)
      expect(pdf417BirthDate(frame.slice(0, length))).toBeNull();
    expect(pdf417BirthDate(Uint8Array.of(...frame, ...frame))).toBeNull();
  });

  it('clears numeric illustration data without guessing a name or birth date', () => {
    // Both illustrations in Québec’s 2023 licence guide decode to 253 digits with no directory.
    const bytes = encode('60442820000229'.padEnd(253, '0'));
    const bytesECI = bytes.slice();
    const symbol = { format: 'PDF417', bytes, bytesECI, hasECI: false, isValid: true };
    expect(observedDocument([symbol])).toBeNull();
    expect([...bytes, ...bytesECI].every((b) => b === 0)).toBe(true);
  });

  it('never accepts multiple symbols, an ECI transform or an invalid read and clears all byte copies', () => {
    const sample = () => ({
      format: 'PDF417',
      bytes: document(),
      bytesECI: document(),
      hasECI: false,
      isValid: true,
    });
    for (const symbols of [
      [sample(), sample()],
      [{ ...sample(), hasECI: true }],
      [{ ...sample(), isValid: false }],
    ]) {
      expect(observedBirthDate(symbols)).toBeNull();
      for (const row of symbols)
        expect([...row.bytes, ...row.bytesECI].every((b) => b === 0)).toBe(true);
    }
    const symbol = sample();
    expect(observedBirthDate([symbol])).toBe('2000-02-29');
    expect(symbol.bytes.every((b) => b === 0)).toBe(true);
    const candidate = sample();
    expect(observedDocument([candidate])?.fullName).toBe('USER HOLDER');
    expect([...candidate.bytes, ...candidate.bytesECI].every((b) => b === 0)).toBe(true);
  });
});
