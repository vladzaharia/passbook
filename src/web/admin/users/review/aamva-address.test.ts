import { describe, expect, it } from 'vitest';
import { readLicence } from './aamva-fields.ts';
import { issuerFor } from './aamva-issuers.ts';

const usa =
  'DAQSAMPLE\nDCSHOLDER\nDACUSER\nDADNONE\nDBB02292000\nDBD01012020\nDBA01012030\nDCGUSA\nDAJWA';

function read(block: string) {
  const issuer = issuerFor(636045);
  if (!issuer) throw new Error('Missing Washington issuer');
  const fields = new Map<string, string>();
  for (const line of block.split('\n')) fields.set(line.slice(0, 3), line.slice(3));
  return readLicence({ fields, issuer, version: 12, kind: 'DL', layout: '6360451200' });
}

describe('AAMVA partial licence data', () => {
  it('keeps readable fields when mandatory values are explicitly unavailable', () => {
    for (const value of ['NONE', 'unavl']) {
      for (const code of ['DBA', 'DBB', 'DBD', 'DCS', 'DAQ', 'DCG']) {
        const block = usa.replace(new RegExp(`${code}[^\\n]+`), code + value);
        const result = read(block);
        expect(result?.fields).toContainEqual(expect.objectContaining({ code, value }));
        expect(result?.birthDate).toBe(code === 'DBB' ? undefined : '2000-02-29');
        expect(result?.expiryDate).toBe(code === 'DBA' ? undefined : '2030-01-01');
        expect(result?.fullName).toBe(code === 'DCS' ? undefined : 'USER HOLDER');
        if (code === 'DCS') {
          expect(result?.familyName).toBeUndefined();
          expect(result?.truncated).toBe(true);
        }
      }
    }
  });

  it('rejects missing fields and conflicting known dates without an issue date', () => {
    for (const code of ['DBA', 'DBB', 'DBD', 'DCS', 'DAQ', 'DCG']) {
      const block = usa.replace(new RegExp(`${code}[^\\n]+\\n`), '');
      expect(read(block)).toBeNull();
    }
    const conflict = usa.replace('DBD01012020', 'DBDunavl').replace('DBA01012030', 'DBA01011999');
    expect(read(conflict)).toBeNull();
  });

  it('preserves partial street data for review without proposing a replacement address', () => {
    for (const suffix of ['', '\nDAKNONE', '\nDAKunavl']) {
      const result = read(usa + '\nDAG1 SAMPLE\nDAITEST' + suffix);
      expect(result?.address).toBeUndefined();
      expect(result?.fields).toContainEqual(
        expect.objectContaining({ code: 'DAG', value: '1 SAMPLE' }),
      );
      expect(result?.fullName).toBe('USER HOLDER');
    }
  });

  it('retains an unknown address region without guessing a country', () => {
    for (const region of ['XX', 'NONE', 'unavl']) {
      const block = `${usa.replace('DAJWA', `DAJ${region}`)}\nDAG1 SAMPLE\nDAITEST`;
      const result = read(block);
      expect(result?.fields).toContainEqual({
        code: 'DAJ',
        label: 'State or province',
        value: region,
      });
      expect(result?.address).toBeUndefined();
    }
  });
});
