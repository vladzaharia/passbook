import { describe, expect, it, vi } from 'vitest';
import { matchesPassport, passportDate, readPassportFrames } from './passport.ts';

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

function line(optional = '<'.repeat(14), expiry = '310101') {
  const id = 'X12345678';
  const birth = '000229';
  const data =
    id +
    digit(id) +
    'USA' +
    birth +
    digit(birth) +
    '<' +
    expiry +
    digit(expiry) +
    optional +
    (optional.startsWith('<') ? '<' : digit(optional));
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

function frame(bottom = line()) {
  return [top, bottom].map((rawValue, i) => ({
    rawValue,
    boundingBox: { x: 30, y: 36 + i * 33, width: 900, height: 25 },
  }));
}

describe('US passport optical cross-check', () => {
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
    expect(matchesPassport(top.replace('USA', 'CAN'), bottom, printed)).toBe(false);
    expect(matchesPassport(top, bottom.replace('USA', 'CAN'), printed)).toBe(false);
    expect(matchesPassport(top.replace('P<', 'PD'), bottom, printed)).toBe(false);
    expect(matchesPassport(top, bottom.slice(0, 43), printed)).toBe(false);
    expect(matchesPassport(top.slice(1), bottom, printed)).toBe(false);
    expect(matchesPassport(top, bottom.replace('000229', 'OOO229'), printed)).toBe(false);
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
