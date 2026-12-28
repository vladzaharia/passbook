import { describe, expect, it, vi } from 'vitest';
import {
  matchesPassport,
  passportDate,
  readPassportDocument,
  readPassportFrames,
} from './passport.ts';

const printed = '2000-02-29';
const top = 'P<USAEXAMPLE<<TEST'.padEnd(44, '<');

function digit(value: string) {
  return String(
    Array.from(value).reduce((total, character, i) => {
      const number = character === '<' ? 0 : parseInt(character, 36);
      return total + number * ([7, 3, 1][i % 3] ?? 0);
    }, 0) % 10,
  );
}

function line(
  optional = '<'.repeat(14),
  expiry = '310101',
  id = 'X12345678',
  nationality = 'USA',
  birth = '000229',
  optionalCheck = optional === '<'.repeat(14) ? '<' : digit(optional),
) {
  const data =
    id +
    digit(id) +
    nationality +
    birth +
    digit(birth) +
    '<' +
    expiry +
    digit(expiry) +
    optional +
    optionalCheck;
  return data + digit(data.slice(0, 10) + data.slice(13, 20) + data.slice(21));
}

function image(width = 1000, height = 180, value = 1): ImageData {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(value),
    colorSpace: 'srgb',
  } as ImageData;
}

function frame(bottom = line(), upper = top) {
  return [upper, bottom].map((rawValue, i) => ({
    rawValue,
    boundingBox: { x: 30, y: 36 + i * 33, width: 900, height: 25 },
  }));
}

function read(upper: string, bottom: string, date = printed) {
  return readPassportDocument(
    { frames: [image(), image(1000, 180, 2)], printed: date },
    { detect: async () => frame(bottom, upper) },
  );
}

describe('TD3 passport optical cross-check', () => {
  it('checks each field and composite without repairing glyphs or guessing the century', () => {
    const bottom = line();
    expect(matchesPassport(top, bottom, printed)).toBe(true);
    expect(matchesPassport(top, line('ABC'.padEnd(14, '<')), printed)).toBe(true);
    for (const index of [0, 9, 13, 19, 21, 27, 28, 42, 43]) {
      const altered =
        bottom.slice(0, index) + (bottom[index] === '1' ? '2' : '1') + bottom.slice(index + 1);
      expect(matchesPassport(top, altered, printed)).toBe(false);
    }
    expect(matchesPassport(top, bottom, '1900-02-29')).toBe(false);
    expect(matchesPassport(top, bottom, '2001-02-28')).toBe(false);
    expect(matchesPassport(top, line(undefined, '310230'), printed)).toBe(false);
    expect(matchesPassport(top.replace('USA', 'CAN'), bottom, printed)).toBe(true);
    expect(matchesPassport(top, bottom.replace('USA', 'CAN'), printed)).toBe(true);
    expect(matchesPassport(top.replace('P<', 'PD'), bottom, printed)).toBe(true);
    expect(matchesPassport(top, bottom.slice(0, 43), printed)).toBe(false);
    expect(matchesPassport(top.slice(1), bottom, printed)).toBe(false);
    expect(matchesPassport(top, bottom.replace('000229', 'OOO229'), printed)).toBe(false);
  });

  it('reports international fields and preserves transliteration, internal fillers and the printed century', async () => {
    const upper = 'PPD<<VON<MUELLER<<ANNA<MARIA'.padEnd(44, '<');
    const bottom = line('AB<123'.padEnd(14, '<'), '300101', 'Q<567<<<<', 'GBN', '990201');
    const result = await read(upper, bottom, '1999-02-01');
    expect(result).toMatchObject({
      kind: 'passport',
      issuingCountry: 'D<<',
      familyName: 'VON MUELLER',
      givenNames: 'ANNA MARIA',
      fullName: 'ANNA MARIA VON MUELLER',
      truncated: false,
      birthDate: '1999-02-01',
      expiryYYMMDD: '300101',
    });
    expect(result).not.toHaveProperty('expiryDate');
    expect(result?.fields.map(({ value }) => value)).toEqual([
      'PP',
      'D',
      'Q<567',
      'VON MUELLER',
      'ANNA MARIA',
      'GBN',
      '1999-02-01',
      'Unspecified',
      '300101',
      'AB<123',
    ]);
    expect((await read(upper, bottom, '1899-02-01'))?.birthDate).toBe('1899-02-01');
    expect(await read(upper, bottom, '1999-02-02')).toBeNull();
  });

  it('recognizes passport subtypes, specimen, special codes and omitted convention nationality', () => {
    for (const type of [
      'PP',
      'PE',
      'PD',
      'PO',
      'PR',
      'PT',
      'PS',
      'PL',
      'PM',
      'P<',
      'PA',
      'PB',
      'PX',
    ])
      expect(matchesPassport(type + top.slice(2), line(), printed)).toBe(true);
    for (const code of ['UTO', 'RKS', 'UNO', 'D<<', 'TWN', 'BRA', 'JPN', 'NGA'])
      expect(matchesPassport(top.replace('USA', code), line(), printed)).toBe(true);
    for (const code of ['XXA', 'XXB', 'XXC', 'XXX', 'GBD', 'UNK'])
      expect(matchesPassport(top, line(undefined, undefined, undefined, code), printed)).toBe(true);
    const omitted = line(undefined, undefined, undefined, '<<<');
    expect(matchesPassport(top.replace('P<', 'PR'), omitted, printed)).toBe(true);
    expect(matchesPassport(top, omitted, printed)).toBe(false);
    for (const code of ['ZZZ', 'XXA', 'D<A', '<<<', 'IAO'])
      expect(matchesPassport(top.replace('USA', code), line(), printed)).toBe(false);
    expect(matchesPassport(top, line(undefined, undefined, undefined, 'ZZZ'), printed)).toBe(false);
    for (const type of ['PU', 'V<', 'P1'])
      expect(matchesPassport(type + top.slice(2), line(), printed)).toBe(false);
  });

  it('distinguishes an organization issuing a laissez-passer from the holder’s nationality', async () => {
    const upper = 'PLXESEXAMPLE<<TEST'.padEnd(44, '<');
    const result = await read(upper, line(undefined, undefined, undefined, 'LCA'));
    expect(result).toMatchObject({ issuingCountry: 'XES', birthDate: printed });
    expect(result?.fields.find(({ code }) => code === 'nationality')).toMatchObject({
      label: 'Nationality',
      value: 'LCA',
    });
    const un = await read(upper.replace('XES', 'UNO'), line());
    expect(un?.fields.find(({ code }) => code === 'nationality')).toMatchObject({
      label: 'Nationality',
      value: 'USA',
    });
  });

  it('handles single names and flags a full name field as potentially truncated', async () => {
    const single = await read('PPIDNSUKARNO'.padEnd(44, '<'), line());
    expect(single).toMatchObject({ fullName: 'SUKARNO', familyName: 'SUKARNO', truncated: false });
    expect(single).not.toHaveProperty('givenNames');
    for (const name of ['A'.repeat(39), `${'A'.repeat(36)}<<B`])
      expect((await read(`PPUTO${name}`, line()))?.truncated).toBe(true);
    for (const name of ['', '<<TEST', 'ONE<<<TWO', 'ONE<<TWO<<THREE', 'ON3', 'MÜLLER'])
      expect(matchesPassport(`PPUTO${name}`.padEnd(44, '<'), line(), printed)).toBe(false);
  });

  it('allows unknown birth components only for a name review and never guesses the century', async () => {
    for (const birth of ['000229', '99<<<<', '<<0229', '<<<<<<', '9901<<']) {
      const bottom = line(undefined, undefined, undefined, undefined, birth);
      const result = await read(top, bottom, '');
      expect(result?.fullName).toBe('TEST EXAMPLE');
      expect(result).not.toHaveProperty('birthDate');
      expect(result?.fields.find(({ code }) => code === 'birthDate')?.value).toBe(
        birth.replaceAll('<', '?'),
      );
      expect(matchesPassport(top, bottom, '')).toBe(false);
      if (birth.includes('<')) expect(await read(top, bottom)).toBeNull();
    }
    for (const birth of ['99<101', '990230', '9900<<', '9913<<', '<<<<00', '<<<<32'])
      expect(
        await read(top, line(undefined, undefined, undefined, undefined, birth), ''),
      ).toBeNull();
  });

  it('checks numeric digits even when the composite is valid and rejects a TD1 continuation', () => {
    const empty = '<'.repeat(14);
    expect(
      matchesPassport(top, line(empty, undefined, undefined, undefined, undefined, '0'), printed),
    ).toBe(true);
    expect(
      matchesPassport(
        top,
        line('A'.padEnd(14, '<'), undefined, undefined, undefined, undefined, '<'),
        printed,
      ),
    ).toBe(false);
    expect(matchesPassport(top, line(empty, undefined, empty.slice(0, 9)), printed)).toBe(false);
    const data = line('1234'.padEnd(14, '<'));
    const extended = `${data.slice(0, 9)}<${data.slice(10, 43)}`;
    const composite = digit(extended.slice(0, 10) + extended.slice(13, 20) + extended.slice(21));
    expect(matchesPassport(top, extended + composite, printed)).toBe(false);
    for (const position of [9, 19, 27, 42]) {
      const bad =
        data.slice(0, position) +
        (data[position] === '1' ? '2' : '1') +
        data.slice(position + 1, 43);
      expect(
        matchesPassport(
          top,
          bad + digit(bad.slice(0, 10) + bad.slice(13, 20) + bad.slice(21)),
          printed,
        ),
      ).toBe(false);
    }
  });

  it('requires two complete stable crops and returns only the printed date', () => {
    const compare = (other: ReturnType<typeof frame>) =>
      passportDate(frame(), other, 1000, 180, printed);
    expect(compare(frame().reverse())).toBe(printed);
    expect(compare(frame(line('ABC'.padEnd(14, '<'))))).toBeNull();
    expect(
      compare(
        frame().map((entry) => ({
          ...entry,
          rawValue: entry.rawValue.replace('EXAMPLE', 'SAMPLES'),
        })),
      ),
    ).toBeNull();
    expect(compare(frame().slice(1))).toBeNull();
    expect(compare([...frame(), ...frame()])).toBeNull();
    const clipped = frame();
    const first = clipped[0];
    if (!first) throw new Error('Missing synthetic line.');
    first.boundingBox.x = 0;
    expect(compare(clipped)).toBeNull();
  });

  it('rejects inconsistent frame dimensions, excess pixels and a reused buffer before detection', async () => {
    const detect = vi.fn(async () => frame());
    for (const reason of ['width', 'height', 'oversize', 'shared'] as const) {
      const first = image(1000, reason === 'oversize' ? 2001 : 180);
      const second =
        reason === 'shared'
          ? first
          : image(
              first.width + Number(reason === 'width'),
              first.height + Number(reason === 'height'),
            );
      second.data.fill(2);
      expect(await readPassportFrames({ frames: [first, second], printed }, { detect })).toBeNull();
      for (const image of [first, second])
        expect(image.data.every((pixel) => pixel === 0)).toBe(true);
    }
    expect(detect).not.toHaveBeenCalled();
  });

  it('compares the original glyphs even if the detector reuses its result objects', async () => {
    const entries = frame();
    const first = image();
    const second = image(1000, 180, 2);
    const detect = async (sample: ImageData) => {
      const entry = entries[0];
      if (entry && sample === second) entry.rawValue = top.replace('USA', 'CAN');
      return entries;
    };
    expect(await readPassportDocument({ frames: [first, second], printed }, { detect })).toBeNull();
    for (const sample of [first, second])
      expect(sample.data.every((pixel) => pixel === 0)).toBe(true);
  });

  it('keeps the two local camera frames private and clears both on failure or success', async () => {
    class Detector {
      async detect() {
        return frame();
      }
    }
    class Interrupted {
      async detect(): Promise<never> {
        throw new Error('Interrupted');
      }
    }
    for (const engine of [new Detector(), new Interrupted(), null]) {
      const a = image();
      const b = image(1000, 180, 2);
      expect(await readPassportFrames({ frames: [a, b], printed }, engine)).toBe(
        engine instanceof Detector ? printed : null,
      );
      for (const sample of [a, b]) expect(sample.data.every((pixel) => pixel === 0)).toBe(true);
    }
  });
});
