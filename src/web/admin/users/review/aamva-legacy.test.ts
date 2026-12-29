import { describe, expect, it } from 'vitest';
import { barcode } from './aamva-fixtures.ts';
import { draftFor } from './document-values.ts';
import { pdf417Document } from './pdf417.ts';

const virginia =
  'DLDAQSAMPLE\nDAAHOLDER,USER,M\nDBB20000229\nDBD20200101\nDBA20300101\nDAG1 MAIN ST\nDAITEST\nDAJVA\nDAK123456789  \nDARDM  ';
const legacy =
  'DLDAQSAMPLE\nDCSHOLDER\nDCTUSER\nDBB02292000\nDBD01012020\nDBA01012030\nDCGUSA\nDAG1 MAIN ST\nDAITEST\nDAJVA\nDAK12345000000';

describe('AAMVA legacy field conventions', () => {
  it('reads both padded lists in the version 01 licence without displaying blank rows', () => {
    const lists = `\nDAS${' '.repeat(10)}\nDAT${' '.repeat(5)}`;
    const result = pdf417Document(barcode(636000, 1, virginia + lists, 'ZVZVASAMPLE'));
    expect(result).toMatchObject({
      fullName: 'USER M HOLDER',
      birthDate: '2000-02-29',
      mailingAddress: { city: 'TEST', postalCode: '123456789' },
    });
    expect(result?.fields.filter((f) => f.code === 'DAS' || f.code === 'DAT')).toEqual([]);
    for (const key of ['DAS', 'DAT']) {
      for (const width of [0, 1, 4, 6, 9, 11]) {
        const padded = `\n${key}${' '.repeat(width)}`;
        expect(pdf417Document(barcode(636000, 1, virginia + padded))).toBeNull();
      }
    }
    expect(pdf417Document(barcode(636000, 1, virginia.replace('DL', 'ID') + lists))).toBeNull();
    expect(pdf417Document(barcode(636000, 2, legacy + lists))).toBeNull();
  });

  it('keeps the initial for comparison but only prefills a spelled-out name', () => {
    for (const extra of ['', '\nDADM', '\nDADUNAVL']) {
      const result = pdf417Document(barcode(636000, 1, virginia + extra));
      expect(result).toMatchObject({ fullName: 'USER M HOLDER', truncated: true });
      expect(draftFor(['full_name', 'birth_date'], result ?? undefined)).toMatchObject({
        fullName: '',
        date: '2000-02-29',
      });
    }
    const full = pdf417Document(barcode(636000, 1, virginia + '\nDADMIDDLE'));
    expect(draftFor(['full_name'], full ?? undefined).fullName).toBe('USER MIDDLE HOLDER');
  });

  it('handles a missing postal code in only one of two address groups', () => {
    const block = virginia + '\nDAL1 MAIN\nDANHOME\nDAOMD\nDAP22345';
    const noHome = pdf417Document(barcode(636000, 1, block.replace('DAP22345', 'DAPUNAVL')));
    expect(noHome?.address).toBeUndefined();
    expect(noHome?.mailingAddress?.postalCode).toBe('123456789');
    const noMail = pdf417Document(barcode(636000, 1, block.replace('DAK123456789  ', 'DAKNONE')));
    expect(noMail?.address?.postalCode).toBe('22345');
    expect(noMail?.mailingAddress).toBeUndefined();
    expect(draftFor(['mailing_address'], noMail ?? undefined).mailing).toEqual({});
  });

  it.each([2, 3])('keeps unavailable markers local on version %i', (version) => {
    const parse = (block: string) => pdf417Document(barcode(636000, version, block));
    const partial = parse(legacy.replace('DCTUSER', 'DCTunavail').replace('DAITEST', 'DAIUNAVAIL'));
    expect(partial).toMatchObject({
      birthDate: '2000-02-29',
      familyName: 'HOLDER',
      truncated: true,
    });
    expect(partial?.fullName).toBeUndefined();
    expect(partial?.address).toBeUndefined();
    expect(partial?.fields).toContainEqual({ code: 'DCT', label: 'Given names', value: 'unavail' });
    const noDate = parse(legacy.replace('DBB02292000', 'DBBunavail'));
    expect(noDate).toMatchObject({ fullName: 'USER HOLDER', address: { city: 'TEST' } });
    expect(noDate?.birthDate).toBeUndefined();
    expect(noDate?.fields).toContainEqual({ code: 'DBB', label: 'Birth date', value: 'unavail' });
    expect(parse(legacy.replace('DBB02292000', 'DBBunavailable'))).toBeNull();
    const alias = parse(`${legacy}\nDBNALIAS`);
    expect(alias?.fields).toContainEqual({
      code: 'DBN',
      label: version === 2 ? 'Alternate name' : 'Alternate family name',
      value: 'ALIAS',
    });
  });

  it('retains the modern date rule outside those versions', () => {
    const modern = legacy.replace('DCT', 'DAC').replace('DBB02292000', 'DBBunavail');
    expect(pdf417Document(barcode(636000, 12, modern))).toBeNull();
  });
});
