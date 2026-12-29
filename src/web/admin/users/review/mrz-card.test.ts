import { describe, expect, it } from 'vitest';
import { passportDate, readPassportDocument } from './passport.ts';

const printed = '1990-05-06';
const name = 'EXAMPLE<<SARA<MAE'.padEnd(30, '<');

function digit(value: string) {
  let total = 0;
  for (const [index, char] of [...value].entries())
    total += (char === '<' ? 0 : parseInt(char, 36)) * ([7, 3, 1][index % 3] ?? 0);
  return String(total % 10);
}

function card(issuer = 'USA', number = 'C12345678', birth = '900506') {
  const extra = 'A12<9';
  const upper =
    number.length > 9
      ? [number.slice(0, 9), '<', number.slice(9), digit(number), '<', extra].join('')
      : [number.padEnd(9, '<'), digit(number.padEnd(9, '<')), extra].join('');
  const expiry = '310102';
  const top = `IP${issuer}${upper.padEnd(25, '<')}`;
  const middle = `${birth}${digit(birth)}F${expiry}${digit(expiry)}${issuer}${'B3'.padEnd(11, '<')}`;
  const composite = top.slice(5) + middle.slice(0, 7) + middle.slice(8, 15) + middle.slice(18);
  return [top, middle + digit(composite), name];
}

function frame(lines: string[]) {
  return lines.map((rawValue, index) => ({
    rawValue,
    boundingBox: { x: 20, y: 20 + index * 33, width: 600, height: 25 },
  }));
}

function image() {
  return { width: 650, height: 160, data: new Uint8ClampedArray(650 * 160 * 4) } as ImageData;
}

function read(lines: string[], date = printed) {
  return readPassportDocument(
    { frames: [image(), image()], printed: date },
    { detect: async () => frame(lines) },
  );
}

describe('TD1 passport cards', () => {
  it('reads the three matching lines and both optional fields', async () => {
    for (const issuer of ['USA', 'IRL']) {
      const result = await read(card(issuer));
      expect(result).toMatchObject({
        kind: 'passport',
        issuingCountry: issuer,
        familyName: 'EXAMPLE',
        givenNames: 'SARA MAE',
        birthDate: printed,
        expiryYYMMDD: '310102',
        truncated: false,
      });
      expect(result?.fields.map(({ value }) => value)).toEqual([
        'Passport card (IP)',
        issuer,
        'C12345678',
        'EXAMPLE',
        'SARA MAE',
        issuer,
        printed,
        'F',
        '310102',
        'A12<9',
        'B3',
      ]);
    }
  });

  it('restricts the passport path to supported issuers, type and nationality', async () => {
    for (const issuer of ['CAN', 'DEU', 'UTO']) expect(await read(card(issuer))).toBeNull();
    for (const type of ['I<', 'ID', 'IA', 'AC', 'P<']) {
      const lines = card();
      lines[0] = `${type}${lines[0]?.slice(2)}`;
      expect(await read(lines)).toBeNull();
    }
    const lines = card();
    lines[1] = lines[1]?.replace('USA', 'IRL') ?? '';
    expect(await read(lines)).toBeNull();
    expect(await read(card('USA', 'X12345678'))).toBeNull();
    expect(await read(card('USA', 'C1234567'))).toBeNull();
  });

  it('validates the continuation and its check digit independently of the composite', async () => {
    const number = 'TEST12345ABCDE';
    const lines = card('IRL', number);
    const result = await read(lines);
    expect(result?.fields.find(({ code }) => code === 'number')?.value).toBe(number);
    expect(result?.fields.find(({ code }) => code === 'optional')?.value).toBe('A12<9');
    const top = lines[0] ?? '';
    const middle = lines[1] ?? '';
    for (const position of [20, 21]) {
      const bad = `${top.slice(0, position)}X${top.slice(position + 1)}`;
      const composite =
        bad.slice(5) + middle.slice(0, 7) + middle.slice(8, 15) + middle.slice(18, 29);
      expect(await read([bad, middle.slice(0, 29) + digit(composite), name])).toBeNull();
    }
  });

  it('rejects bad checks, clipped lines and frame disagreement', async () => {
    const lines = card();
    for (const [row, column] of [
      [0, 14],
      [0, 17],
      [1, 6],
      [1, 14],
      [1, 20],
      [1, 29],
    ] as const) {
      const modified = [...lines];
      const original = modified[row] ?? '';
      modified[row] =
        original.slice(0, column) +
        (original[column] === '1' ? '2' : '1') +
        original.slice(column + 1);
      expect(await read(modified)).toBeNull();
    }
    const first = frame(lines);
    const compare = (other: ReturnType<typeof frame>) =>
      passportDate(first, other, 650, 160, printed);
    expect(compare(frame(lines).reverse())).toBe(printed);
    expect(compare(frame(lines.slice(0, 2)))).toBeNull();
    expect(compare(frame([...lines.slice(0, 2), 'OTHER'.padEnd(30, '<')]))).toBeNull();
    const clipped = frame(lines);
    const last = clipped[2];
    if (!last) throw new Error('Missing synthetic line.');
    last.boundingBox.y = 150;
    expect(compare(clipped)).toBeNull();
  });

  it('keeps unknown dates out of birth-date checks and flags possible truncation', async () => {
    const lines = card('USA', 'C12345678', '90<<<<');
    lines[2] = 'A'.repeat(30);
    expect(await read(lines)).toBeNull();
    const result = await read(lines, '');
    expect(result).toMatchObject({ truncated: true, fullName: 'A'.repeat(30) });
    expect(result).not.toHaveProperty('birthDate');
  });
});
