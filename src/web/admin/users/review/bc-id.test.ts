import { describe, expect, it } from 'vitest';
import { readBcId } from './bc-id.ts';
import { pdf417Document } from './pdf417.ts';

function specimen() {
  const track1 = '%BCVICTORIA^EXAMPLE,$ALEX^1 TEST ST$UNIT 8$^?';
  const track2 = ';6360281234567=310420000229=?';
  const track3 = `_%0AV0V 0V0${' '.repeat(4 + 2 + 10 + 4)}M175070BRNBRN${'0'.repeat(10)}${' '.repeat(16)}123456ABCDE?`;
  return track1 + track2 + track3;
}

describe('BC government ID barcode', () => {
  it('reads only public-facing fields and retains partial expiry without guessing a century', () => {
    const result = readBcId(specimen());
    expect(result).toMatchObject({
      kind: 'id',
      issuingCountry: 'CAN',
      familyName: 'EXAMPLE',
      givenNames: 'ALEX',
      birthDate: '2000-02-29',
      expiryYYMM: '3104',
      fullName: 'ALEX EXAMPLE',
      address: {
        city: 'VICTORIA',
        country: 'CA',
        region: 'BC',
        postalCode: 'V0V 0V0',
        line1: '1 TEST ST',
        line2: 'UNIT 8',
      },
      fields: expect.arrayContaining([{ code: 'height', label: 'Height (cm)', value: '175' }]),
    });
    expect(pdf417Document(new TextEncoder().encode(specimen()))).toEqual(result);
    expect(JSON.stringify(result)).not.toContain('1234567');
    expect(JSON.stringify(result)).not.toContain('0000000000');
    expect(JSON.stringify(result)).not.toContain('ABCDE');
    expect(result?.expiryDate).toBeUndefined();
  });

  it('does not autofill fields potentially cut off at the fixed boundary', () => {
    const data = specimen()
      .replace('EXAMPLE,$ALEX^', `EXAMPLE,$${'A'.repeat(26)}`)
      .replace('VICTORIA^', 'A'.repeat(13));
    const result = readBcId(data);
    expect(result?.truncated).toBe(true);
    expect(result?.address).toBeUndefined();
    expect(result?.fields).toContainEqual({ code: 'city', label: 'City', value: 'A'.repeat(13) });
  });

  it('retains the printed BC fields but needs review when the postal code is blank', () => {
    const result = readBcId(specimen().replace('V0V 0V0', ' '.repeat(7)));
    expect(result).toMatchObject({ birthDate: '2000-02-29', fullName: 'ALEX EXAMPLE' });
    expect(result?.address).toBeUndefined();
    expect(result?.fields).toContainEqual({ code: 'city', label: 'City', value: 'VICTORIA' });
  });

  it('rejects malformed framing and invalid dates', () => {
    expect(readBcId(specimen().replace('636028', '636012'))).toBeNull();
    expect(readBcId(specimen().replace('3104', '3113'))).toBeNull();
    expect(readBcId(specimen().replace('20000229', '20010229'))).toBeNull();
    expect(readBcId(specimen().slice(0, -1))).toBeNull();
  });
});
