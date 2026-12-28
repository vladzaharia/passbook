import { describe, expect, it } from 'vitest';
import { barcode, usa } from './aamva-fixtures.ts';
import { issuerFor } from './aamva-issuers.ts';
import { pdf417Document } from './pdf417.ts';

const canada =
  'IDDAQSAMPLE\nDCSÉCHANTILLON\nDACTEST\nDADNONE\nDBB20000229\nDBD20200101\nDBA20300101\nDCGCAN\nDAJQC';

describe('AAMVA licence and identification documents', () => {
  it('separates the residence from the mailing address on version 01', () => {
    const mail =
      'DLDAQSAMPLE\nDAAHOLDER,USER\nDBB20000229\nDBD20200101\nDBA20300101\nDAGPO BOX 2\nDAITEST\nDAJVA\nDAK12345';
    const delivery = {
      line1: 'PO BOX 2',
      city: 'TEST',
      region: 'VA',
      country: 'US',
      postalCode: '12345',
    };
    const single = pdf417Document(barcode(636000, 1, mail));
    expect(single?.address).toBeUndefined();
    expect(single?.mailingAddress).toEqual(delivery);
    const both = pdf417Document(
      barcode(636000, 1, `${mail}\nDAL1 MAIN\nDAM3B\nDANHOME\nDAOMD\nDAP22345`),
    );
    expect(both).toMatchObject({
      residenceOnly: true,
      address: {
        line1: '1 MAIN',
        city: 'HOME',
        line2: '3B',
        region: 'MD',
        country: 'US',
        postalCode: '22345',
      },
      mailingAddress: delivery,
    });
  });

  it('recognizes all 50 states, DC, five territories, ten provinces and three territories of Canada', () => {
    const iins = [
      ...Array.from({ length: 9 }, (_, index) => 604426 + index),
      ...Array.from({ length: 63 }, (_, index) => 636000 + index),
    ];
    const issuers = iins
      .filter((code) => code !== 636027)
      .map(issuerFor)
      .filter((row) => row !== null);
    expect(
      new Set(issuers.filter((row) => row.country === 'USA').map((row) => row.region)).size,
    ).toBe(56);
    expect(
      new Set(issuers.filter((row) => row.country === 'CAN').map((row) => row.region)).size,
    ).toBe(13);
    for (const iin of iins) {
      const issuer = issuerFor(iin);
      if (!issuer?.extension) continue;
      const block = issuer.country === 'USA' ? usa : canada;
      expect(
        pdf417Document(barcode(iin, 10, block, `${issuer.extension + issuer.extension}A1`)),
      ).toMatchObject({
        issuingCountry: issuer.country,
        birthDate: '2000-02-29',
      });
    }
  });

  it('uses the issuing country for dates and the address region for the postal address', () => {
    const result = pdf417Document(
      barcode(
        604428,
        10,
        `${canada}\nDAG123 RUE\nDAHUNIT 4\nDAIMONTRÉAL\nDAKH0H 0H0\nDDJ20210228\nDDK1`,
        'ZQZQA1',
      ),
    );
    expect(result).toMatchObject({
      kind: 'id',
      familyName: 'ÉCHANTILLON',
      fullName: 'TEST ÉCHANTILLON',
      issuingCountry: 'CAN',
      birthDate: '2000-02-29',
      expiryDate: '2030-01-01',
      address: {
        line1: '123 RUE',
        line2: 'UNIT 4',
        city: 'MONTRÉAL',
        region: 'QC',
        country: 'CA',
        postalCode: 'H0H 0H0',
      },
      fields: expect.arrayContaining([
        { code: 'DDJ', label: 'Under 21 until', value: '2021-02-28' },
      ]),
    });
    expect(result?.fields.some(({ code }) => code === 'DDK' || code === 'ZQA')).toBe(false);
    const otherState = pdf417Document(
      barcode(636014, 9, `${usa}\nDAG1 SAMPLE\nDAITEST\nDAK123450000`),
    );
    expect(otherState?.address).toMatchObject({ country: 'US', region: 'WA', postalCode: '12345' });
    expect(otherState?.fields).toContainEqual({
      code: 'DAK',
      label: 'Postal code',
      value: '123450000',
    });
    for (const postal of ['1234500000', '123450001', 'A12340000']) {
      const doc = pdf417Document(barcode(636014, 9, `${usa}\nDAG1 SAMPLE\nDAITEST\nDAK${postal}`));
      expect(doc?.address?.postalCode).toBe(postal);
    }
  });

  it('signals manual name review when a component or its completeness is unknown', () => {
    const complete = `${usa}\nDDEN\nDDFN\nDDGN`;
    expect(pdf417Document(barcode(636045, 10, complete))?.truncated).toBeUndefined();
    for (const block of [
      usa,
      complete.replace('DDEN', 'DDEU'),
      complete.replace('DDFN', 'DDFU'),
      complete.replace('DDGN', 'DDGU'),
      complete.replace('DACUSER\n', ''),
      complete.replace('DACUSER', 'DACUNAVL'),
      complete.replace('DACUSER', 'DACNONE'),
      complete.replace('DADNONE', 'DADUNAVL'),
    ])
      expect(pdf417Document(barcode(636045, 10, block))?.truncated).toBe(true);
  });

  it('uses the version 12 meanings for new fields and leaves retired codes uninterpreted', () => {
    const block = `${usa}\nDDM1\nDDN1\nDDO1\nDDP1\nDDCINFO\nDBNINFO`;
    expect(pdf417Document(barcode(636045, 12, block))?.fields).toEqual(
      expect.arrayContaining([
        { code: 'DDM', label: 'Commercial licence', value: '1' },
        { code: 'DDN', label: 'Non-domiciled', value: '1' },
        { code: 'DDO', label: 'Enhanced credential', value: '1' },
        { code: 'DDP', label: 'Permit', value: '1' },
        { code: 'DDC', label: 'DDC', value: 'INFO' },
        { code: 'DBN', label: 'DBN', value: 'INFO' },
      ]),
    );
  });

  it('keeps middle names, suffixes, truncation indicators and optional fields across modern versions', () => {
    for (let version = 4; version <= 12; version++) {
      const result = pdf417Document(
        barcode(
          636045,
          version,
          `${usa.replace('DADNONE', 'DADONE,TWO')}\nDCUJR\nDDET\nDDFN\nDDGU\nDCAQ\nDAU170 cm`,
        ),
      );
      expect(result).toMatchObject({
        kind: 'licence',
        familyName: 'HOLDER',
        givenNames: 'USER',
        middleName: 'ONE,TWO',
        suffix: 'JR',
        fullName: 'USER ONE TWO HOLDER JR',
        truncated: true,
        fields: expect.arrayContaining([{ code: 'DAU', label: 'Height', value: '170 cm' }]),
      });
    }
  });

  it('reads the DL/ID-2000 header, composite name and YYYYMMDD dates', () => {
    const old =
      'DLDAQSAMPLE\nDAAHOLDER,USER,MIDDLE,JR\nDBB20000229\nDBD20200101\nDBA20300101\nDAJVA\nPAB20300101';
    expect(pdf417Document(barcode(636000, 1, old))).toMatchObject({
      fullName: 'USER MIDDLE HOLDER JR',
      birthDate: '2000-02-29',
      expiryDate: '2030-01-01',
      fields: expect.arrayContaining([
        { code: 'PAB', label: 'Permit expiry date', value: '2030-01-01' },
      ]),
    });
    expect(pdf417Document(barcode(636000, 1, `${old}\nDABCONFLICT`))).toBeNull();
  });

  it('checks a version 01 middle initial against the separate middle name', () => {
    const old = 'DLDAQSAMPLE\nDAAHOLDER,USER,M,JR\nDBB20000229\nDBD20200101\nDBA20300101\nDAJVA';
    expect(pdf417Document(barcode(636000, 1, `${old}\nDADMIDDLE`))).toMatchObject({
      fullName: 'USER MIDDLE HOLDER JR',
      birthDate: '2000-02-29',
    });
    expect(pdf417Document(barcode(636000, 1, `${old}\nDADOTHER`))).toBeNull();
    const conflict = old.replace(',M,', ',MARK,');
    expect(pdf417Document(barcode(636000, 1, `${conflict}\nDADMIDDLE`))).toBeNull();
  });

  it.each([2, 3])('removes only US ZIP padding from a version %i address candidate', (version) => {
    const block = usa.replace('DACUSER\nDADNONE', 'DCTUSER');
    const base = `${block}\nDAG1 SAMPLE\nDAITEST\nDAK`;
    const result = pdf417Document(barcode(636045, version, `${base}01234000000`));
    expect(result?.address?.postalCode).toBe('01234');
    expect(result?.fields).toContainEqual({
      code: 'DAK',
      label: 'Postal code',
      value: '01234000000',
    });
    expect(
      pdf417Document(barcode(636045, version, `${base}12345678900`))?.address?.postalCode,
    ).toBe('12345678900');
    const other = base.replace('DAJWA', 'DAJBC');
    expect(
      pdf417Document(barcode(636045, version, `${other}01234000000`))?.address?.postalCode,
    ).toBe('01234000000');
  });

  it('reads combined given names and the 2003 and 2005 Canadian date formats', () => {
    const early = usa
      .replace('DACUSER\nDADNONE', 'DCTUSER MIDDLE')
      .replace('DCGUSA\nDAJWA', 'DCGCDN\nDAJON');
    const later = canada.replace('DACTEST\nDADNONE', 'DCTUSER MIDDLE');
    for (const [version, block] of [
      [2, early],
      [3, later],
    ] as const) {
      expect(pdf417Document(barcode(636012, version, block))).toMatchObject({
        givenNames: 'USER MIDDLE',
        birthDate: '2000-02-29',
        issuingCountry: 'CAN',
      });
    }
  });

  it('checks version 12 signature framing and coverage and excludes both from review', () => {
    const codes = usa
      .slice(2)
      .split('\n')
      .map((line) => line.slice(0, 3))
      .join(',');
    const signature = `\nSIG${'a'.repeat(80)}`;
    const signed = `${usa}\nSCV${codes};ZVA${signature}`;
    const result = pdf417Document(barcode(636000, 12, signed, 'ZVZVA1'));
    expect(result?.birthDate).toBe('2000-02-29');
    expect(result?.fields.some((row) => row.code === 'SIG' || row.code === 'SCV')).toBe(false);
    expect(pdf417Document(barcode(636000, 11, signed, 'ZVZVA1'))).toBeNull();
    expect(pdf417Document(barcode(636000, 12, signed))).toBeNull();
    expect(pdf417Document(barcode(636000, 12, usa + signature.slice(0, -1)))).toBeNull();
  });

  it('accepts the diplomatic issuer without inventing a state or local extension', () => {
    expect(pdf417Document(barcode(636027, 10, usa))?.fields).toContainEqual({
      code: 'issuer',
      label: 'Issuing jurisdiction',
      value: 'US Department of State',
    });
    expect(pdf417Document(barcode(636027, 10, usa, 'ZSZSA1'))).toBeNull();
  });

  it('rejects unrecognized issuers and versions, mismatched country, bad dates and ambiguous subfiles', () => {
    for (const frame of [
      barcode(636057, 10, usa),
      barcode(636056, 10, usa),
      barcode(636000, 0, usa),
      barcode(636000, 13, usa),
      barcode(636000, 10, canada),
      barcode(636012, 10, usa),
      barcode(636000, 10, usa.replace('DAJWA', 'DAJX1')),
      barcode(636000, 10, usa.replace('DBB02292000', 'DBB20000229')),
      barcode(636000, 10, usa.replace('DBD01012020', 'DBD01011999')),
      barcode(636000, 10, usa.replace('DBA01012030', 'DBA01012019')),
      barcode(636000, 10, `${usa}\nDDEQ`),
      barcode(636000, 10, `${usa}\nDCSOTHER`),
      barcode(636000, 10, `${usa}\nDCSX\x1e`),
      barcode(636000, 10, usa, 'ZQZQA1'),
      barcode(636000, 10, usa, 'ZVZVA1', 'ZVZVB1'),
      barcode(636000, 10, 'ZVZVA1', usa),
      barcode(636000, 10, usa, canada),
      barcode(636000, 10, usa, 'ZVDBB01012000'),
      barcode(636000, 10, `${usa}\nZVA1`),
    ])
      expect(pdf417Document(frame)).toBeNull();
  });
});
