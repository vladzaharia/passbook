import { describe, expect, it } from 'vitest';
import { barcode, barcodeWithJurisdiction, usa } from './aamva-fixtures.ts';
import { pdf417Document } from './pdf417.ts';

describe('Issuer calibration layouts with synthetic data', () => {
  it('limits intentionally blank fields to the Michigan 10/J00 calibration layout', () => {
    const michigan = usa.replace('DCGUSA\nDAJWA', 'DCG \nDAJMI');
    const block = `${michigan}\nDCA\nDCB \nDCD\nDAU\nDAY \nDCF\nDAG1 TEST\nDAITEST\nDAK123451234`;
    const result = pdf417Document(barcode(636032, 10, block, 'ZMZMA01'));
    expect(result).toMatchObject({
      issuingCountry: 'USA',
      address: { postalCode: '123451234' },
      fields: expect.arrayContaining([
        { code: 'ZMA', label: 'Inventory control overflow', value: '01' },
      ]),
    });
    expect(result?.fields.some((row) => !row.value)).toBe(false);
    for (const malformed of [
      barcode(636032, 10, `${block}\nDCGUSA`),
      barcode(636032, 10, `${block}\nDCF`),
      barcode(636032, 10, block.replace('DCG ', 'DCGCAN')),
      barcode(636032, 10, block.replace('DCG \n', '')),
      barcode(636032, 10, block.replace('DCA\n', 'DCA  \n')),
      barcode(636032, 11, block),
      barcode(636000, 10, block),
    ])
      expect(pdf417Document(malformed)).toBeNull();
  });

  it('handles the Virginia 10/J02 blank suffix and unavailable hazmat date privately', () => {
    const va = (block: string) =>
      barcodeWithJurisdiction(636000, 10, '02', block, `ZVZVA${'X'.repeat(90)}`);
    const block = `${usa}\nDCU\nDDC00000000`;
    for (const kind of ['DL', 'ID']) {
      const result = pdf417Document(va(block.replace('DL', kind)));
      expect(result?.suffix).toBeUndefined();
      expect(result?.fields).toContainEqual({
        code: 'DDC',
        label: 'Hazmat endorsement expiry',
        value: 'UNAVL',
      });
      expect(result?.fields.some((row) => row.code === 'ZVA')).toBe(false);
    }
    expect(pdf417Document(va(block.replace('DCU', 'DCU     ')))?.birthDate).toBe('2000-02-29');
    expect(pdf417Document(va(block.replace('DCU', 'DCU      ')))).toBeNull();
    expect(pdf417Document(va(`${block}\nDCU`))).toBeNull();
    expect(pdf417Document(barcode(636000, 10, block))).toBeNull();
    expect(pdf417Document(barcode(636000, 10, `${usa}\nDDC00000000`))).toBeNull();
    for (const code of ['DBA', 'DBB', 'DBD']) {
      for (const value of ['00000000', '']) {
        const malformed = block.replace(new RegExp(`${code}\\d{8}`), code + value);
        expect(pdf417Document(va(malformed))).toBeNull();
      }
    }
  });

  it('reads a final LF and only the empty fields on the Florida 09/J00 sheet', () => {
    const block = `${usa.replace('DAJWA', 'DAJFL')}\n`;
    const local = 'ZFZFA\nZFB\nZFCSAMPLE\nZFD\nZFE\nZFF\nZFG\nZFH\nZFI\nZFJ\nZFK\n';
    const read = (details = block, extension = local) =>
      pdf417Document(barcode(636010, 9, details, extension));
    const result = read();
    expect(result?.birthDate).toBe('2000-02-29');
    expect(result?.fields.filter((row) => row.code.startsWith('Z'))).toEqual([
      { code: 'ZFC', label: 'Safe driver', value: 'SAMPLE' },
    ]);
    for (const invalid of [
      local.replace('ZFCSAMPLE', 'ZFC'),
      local.replace('ZFA\n', 'ZFA \n'),
      local.replace('ZFK\n', 'ZFL\n'),
      local.replace('ZFA\n', 'ZFA\nZFA\n'),
      local.replace('ZFK\n', 'ZFK\n\n'),
      local.replace('ZFK\n', '\nZFK\n'),
    ])
      expect(read(block, invalid)).toBeNull();
    expect(read(block.replace('DACUSER', 'DAC'))).toBeNull();
    expect(read(block.replace('DACUSER', 'DACUSER\r'))).toBeNull();
    expect(pdf417Document(barcodeWithJurisdiction(636010, 9, '01', block, local))).toBeNull();
  });

  it('keeps protected and unknown data inside the decoder while preserving identity fields', () => {
    const legacy = 'DLDAQSAMPLE\nDAAHOLDER,USER\nDBB20000229\nDBD20200101\nDBA20300101\nDAJVA';
    for (const encoded of [
      barcode(636010, 9, `${usa}\nDCLPRIVATE\nDDKPRIVATE`, 'ZFZFDPRIVATE\nZFFPRIVATE\nZFJPRIVATE'),
      barcode(636054, 11, `${usa}\nDCLPRIVATE`, 'ZNZNDPRIVATE'),
      barcode(636000, 1, `${legacy}\nDBHPRIVATE\nDBGPRIVATE\nDBKPRIVATE\nDBMPRIVATE`),
    ]) {
      const doc = pdf417Document(encoded);
      expect(doc).toMatchObject({ fullName: 'USER HOLDER', birthDate: '2000-02-29' });
      expect(JSON.stringify(doc)).not.toContain('PRIVATE');
    }
    const modern = pdf417Document(barcode(636010, 9, `${usa}\nDBGALT`));
    expect(modern?.fields).toContainEqual({
      code: 'DBG',
      label: 'Alternate given name',
      value: 'ALT',
    });
  });

  it('treats the Nebraska 09/J00 extension prefix as a boundary, never a field', () => {
    const block = `${usa.replace('DAJWA', 'DAJNE')}\n`;
    const extension = 'ZNZN\nZNBSAMPLE\nZNC000\n';
    const read = (local: string) => pdf417Document(barcode(636054, 9, block, local));
    expect(read(extension)?.fields.filter((row) => row.code.startsWith('Z'))).toEqual([
      { code: 'ZNB', label: 'Reformatted name', value: 'SAMPLE' },
      { code: 'ZNC', label: 'Height (ft/in)', value: '000' },
    ]);
    for (const bad of ['ZNZN\n', 'ZNZN\nZN\nZNB1\n', 'ZNZN\nZNB\n', 'ZNZN\nZNB1\nZNB2\n']) {
      expect(read(bad)).toBeNull();
    }
    expect(pdf417Document(barcode(636054, 11, block, extension))).toBeNull();
    expect(pdf417Document(barcode(636010, 9, block, extension))).toBeNull();
    expect(pdf417Document(barcode(636045, 9, block))).toBeNull();
  });
});
