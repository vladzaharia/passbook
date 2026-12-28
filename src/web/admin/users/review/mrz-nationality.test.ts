import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchesPassport, passportDate, readPassportDocument } from './passport.ts';

const top = 'P<USAEXAMPLE<<TEST'.padEnd(44, '<');
const row = 'X123456785C0D0002299F31010121234567891234566';
const printed = '2000-02-29';
const clear = vi.fn();

function image(width: number, height: number) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) } as ImageData;
}

// Use intact synthetic ink bands to exercise the optical veto without a text recognizer.
function frame(offset = 2, letterColumn = 11) {
  const result = image(960, 155);
  for (const i of [letterColumn, 13, 14, 15, 23, 25]) {
    const x = 40 + 20 * i;
    for (let y = 70 + (i === letterColumn ? offset : 0); y < 94; y++) {
      for (let j = x + 5; j <= x + 15; j++) {
        if (j > x + 7 && j < x + 13 && y > 75 && y < 91) continue;
        const p = (y * result.width + j) * 4;
        result.data.fill(0, p, p + 3);
      }
    }
  }
  return result;
}

function boxes(bottom: string, upper = top) {
  return [upper, bottom].map((rawValue, i) => ({
    rawValue,
    boundingBox: { x: 40, y: 36 + 34 * i, width: 880, height: 24 },
  }));
}

class Canvas {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return {
      putImageData: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      clearRect: clear,
      getImageData: () => image(this.width, this.height),
    };
  }
}

function reader(prefix: string[] = ['COD', 'COD'], left = row, right = left) {
  vi.stubGlobal('OffscreenCanvas', Canvas);
  const crops: ImageData[] = [];
  const readings = [boxes(left), boxes(right)];
  const detect = vi.fn(async (input: ImageData) => {
    const reading = readings.shift();
    if (reading) return reading;
    crops.push(input);
    const field = prefix.shift();
    if (!field) throw new Error('Recognition interrupted');
    return field
      .split(' ')
      .map((rawValue) => ({ rawValue, boundingBox: { x: 16, y: 16, width: 112, height: 44 } }));
  });
  const read = (first = frame(), second = frame(), date = printed) =>
    readPassportDocument({ frames: [first, second], printed: date }, { detect });
  return { crops, detect, read };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a separate optical read of a TD3 nationality', () => {
  it('labels the UN affiliation on a laissez-passer and retains the encoded organization', async () => {
    for (const issuer of ['UNO', 'UNA']) {
      for (const affiliation of ['UNO', 'UNA']) {
        const upper = `PL${issuer}EXAMPLE<<TEST`.padEnd(44, '<');
        const result = await readPassportDocument(
          { frames: [frame(2, 12), frame(2, 12)], printed },
          { detect: async () => boxes(row.replace('C0D', affiliation), upper) },
        );
        expect(result?.fields.find(({ code }) => code === 'nationality')).toEqual({
          code: 'nationality',
          label: 'Official of',
          value: affiliation,
        });
      }
    }
  });

  it('requires two fresh reads of a distinct field and erases every crop', async () => {
    const { read, detect, crops } = reader();
    const first = frame(),
      second = frame();
    const result = await read(first, second);
    expect(result?.fields).toContainEqual({
      code: 'nationality',
      label: 'Nationality',
      value: 'COD',
    });
    expect(result?.birthDate).toBe(printed);
    expect(detect).toHaveBeenCalledTimes(4);
    expect(crops).toHaveLength(2);
    expect(crops[0]).not.toBe(crops[1]);
    expect(clear).toHaveBeenCalledTimes(4);
    for (const f of [first, second, ...crops])
      expect(f.data.every((value) => value === 0)).toBe(true);
  });

  it('never rewrites text, reinterprets an equal-height zero or relies on a one-pixel difference', async () => {
    expect(matchesPassport(top, row, printed)).toBe(false);
    expect(passportDate(boxes(row), boxes(row), 960, 155, printed)).toBeNull();
    for (const input of [frame(0), frame(1), frame(6), image(960, 155)]) {
      const { read, detect } = reader();
      expect(await read(input)).toBeNull();
      expect(detect).toHaveBeenCalledTimes(2);
    }
    const { read, crops } = reader();
    expect(await read(frame(), frame(0))).toBeNull();
    expect(crops).toHaveLength(1);
  });

  it('rejects ambiguous fields, different neighboring letters and interrupted detections', async () => {
    for (const inputs of [
      ['COD', 'COG'],
      ['COD', 'C0D'],
      ['COD COD'],
      ['ZZZ'],
      ['COG', 'COG'],
      ['COD'],
    ]) {
      const { read, crops } = reader(inputs);
      expect(await read()).toBeNull();
      expect(crops.every((c) => c.data.every((value) => value === 0))).toBe(true);
    }
  });

  it('checks for a printed zero even if both full-line reads offered a letter', async () => {
    const text = row.replace('C0D', 'TON');
    const current = reader(undefined, text);
    expect(await current.read(frame(), frame(0))).toBeNull();
    expect(current.crops).toEqual([]);
    for (const [line, date] of [
      ['X123456785TON9911226F32121271234567891234564', '1999-11-22'],
      ['X123456785TON9911020F32121271234567891234564', '1999-11-02'],
    ] as const) {
      expect(matchesPassport(top, line, date)).toBe(true);
      const candidate = reader(undefined, line);
      expect(await candidate.read(frame(0), frame(0), date)).toBeNull();
      expect(candidate.crops).toEqual([]);
    }
  });

  it('requires two complete resampled rows when one printed glyph produced two observations', async () => {
    const split = row.replace('C0D', 'CO0D');
    const good = row.replace('C0D', 'COD');
    expect(matchesPassport(top, split, printed)).toBe(false);
    expect(passportDate(boxes(split), boxes(split), 960, 155, printed)).toBeNull();
    vi.stubGlobal('OffscreenCanvas', Canvas);
    const read = async (again: string, expectedSecond = split) => {
      const held: ImageData[] = [];
      const first = frame(),
        second = frame();
      const detect = vi.fn(async (input: ImageData) => {
        if (input === first) return boxes(split);
        if (input === second) return boxes(expectedSecond);
        held.push(input);
        return boxes(held.length === 1 ? good : again).map(({ rawValue, boundingBox: box }) => ({
          rawValue,
          boundingBox: { ...box, x: box.x * 1.5, width: box.width * 1.5 },
        }));
      });
      const result = await readPassportDocument({ frames: [first, second], printed }, { detect });
      expect(held).toHaveLength(expectedSecond === split ? 2 : 0);
      for (const f of held) expect(f.data.every((value) => value === 0)).toBe(true);
      return result;
    };
    expect((await read(good))?.birthDate).toBe(printed);
    for (const altered of [
      split,
      good.replace('COD', 'COG'),
      good.replace('X', 'Y'),
      good.slice(0, -1),
    ])
      expect(await read(altered)).toBeNull();
    expect(await read(good, good)).toBeNull();
  });

  it('keeps original frame agreement, date checks and checksums mandatory', async () => {
    const good = row.replace('C0D', 'COD');
    const different = reader(undefined, row, good);
    expect(await different.read()).toBeNull();
    expect(different.crops).toEqual([]);
    expect(await reader().read(frame(), frame(), '2000-02-28')).toBeNull();
    expect(await reader(undefined, `${row.slice(0, -1)}5`).read()).toBeNull();
    const exact = reader(undefined, good);
    expect((await exact.read())?.birthDate).toBe(printed);
    expect(exact.crops).toEqual([]);
  });
});
