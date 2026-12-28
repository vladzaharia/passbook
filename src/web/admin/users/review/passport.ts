import type { DocumentRead } from './document-read.ts';
import { parsePassportCard } from './mrz-card.ts';
import { validIssuer, validNationality } from './mrz-codes.ts';
import { check, passportFields } from './mrz-fields.ts';

interface Line {
  rawValue: string;
  boundingBox: { x: number; y: number; width: number; height: number };
}

// Older booklets allow an issuer-selected second letter. PU is reserved for
// single-sheet documents. ICAO Doc 9303-4 §4.4 standardized subtypes in 2026.
// ICAO Doc 9303-4 §§4.2.2–4.4. A TD3 number occupies at most nine positions.
// The two-digit year can corroborate a printed date but cannot supply its century.
function parsePassport(top: string, bottom: string, printed: string): DocumentRead | null {
  if (
    top.length !== 44 ||
    bottom.length !== 44 ||
    !/^[A-Z0-9<]{9}[0-9][A-Z<]{3}[0-9<]{6}[0-9][FM<][0-9]{7}[A-Z0-9<]{14}[0-9<][0-9]$/.test(bottom)
  )
    return null;

  const type = top.slice(0, 2);
  const issuingCountry = top.slice(2, 5);

  const number = bottom.slice(0, 9);
  const nationality = bottom.slice(10, 13);
  const birth = bottom.slice(13, 19);
  const sex = bottom.charAt(20);
  const expiry = bottom.slice(21, 27);
  const optional = bottom.slice(28, 42);
  const composite = bottom.slice(0, 10) + bottom.slice(13, 20) + bottom.slice(21, 43);
  if (
    !/^P[A-Z<]$/.test(type) ||
    type === 'PU' ||
    !validIssuer(issuingCountry) ||
    !validNationality(nationality, type) ||
    !check(number, bottom.charAt(9)) ||
    !check(birth, bottom.charAt(19)) ||
    !check(expiry, bottom.charAt(27)) ||
    !(
      check(optional, bottom.charAt(42)) ||
      (optional === '<'.repeat(14) && bottom.charAt(42) === '<')
    ) ||
    !check(composite, bottom.charAt(43))
  )
    return null;

  return passportFields(
    {
      type,
      issuingCountry,
      number,
      nameField: top.slice(5),
      nationality,
      birth,
      sex,
      expiry,
      optional: [optional],
    },
    printed,
  );
}

export function matchesPassport(top: string, bottom: string, printed: string): boolean {
  return printed !== '' && parsePassport(top, bottom, printed) !== null;
}

function lines(frame: readonly Line[], width: number, height: number) {
  if (frame.length !== 2 && frame.length !== 3) return null;
  const length = frame.length === 2 ? 44 : 30;
  const ordered = [...frame].sort((a, b) => a.boundingBox.y - b.boundingBox.y);
  let previous: Line['boundingBox'] | undefined;
  for (const { boundingBox: box, rawValue } of ordered) {
    if (
      rawValue.length !== length ||
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
      box.x <= 0 ||
      box.y <= 0 ||
      box.x + box.width >= width ||
      box.y + box.height >= height ||
      box.width < length * 10 ||
      box.height < 12 ||
      box.width / box.height < (length === 44 ? 16 : 11) ||
      box.width / box.height > (length === 44 ? 48 : 33)
    )
      return null;
    if (
      previous &&
      (previous.y + previous.height > box.y ||
        box.y - previous.y > previous.height * 2.5 ||
        Math.abs(previous.x - box.x) > previous.width / length ||
        Math.abs(previous.width - box.width) > previous.width / length)
    )
      return null;
    previous = box;
  }
  return ordered.map(({ rawValue }) => rawValue);
}

function matchingDocument(
  a: ReturnType<typeof lines>,
  b: ReturnType<typeof lines>,
  printed: string,
) {
  if (!a || !b || a.length !== b.length || !a.every((line, i) => line === b[i])) return null;
  const [top, middle, bottom] = a;
  if (!top || !middle) return null;
  return bottom
    ? parsePassportCard(top, middle, bottom, printed)
    : parsePassport(top, middle, printed);
}

export function passportDate(
  first: readonly Line[],
  second: readonly Line[],
  width: number,
  height: number,
  printed: string,
): string | null {
  return (
    matchingDocument(lines(first, width, height), lines(second, width, height), printed)
      ?.birthDate ?? null
  );
}

export interface PassportFrames {
  frames: [ImageData, ImageData];
  printed: string;
}

export interface PassportDetector {
  detect(image: ImageData): Promise<readonly Line[]>;
}

export async function readPassportDocument(
  data: PassportFrames,
  detector: PassportDetector | null,
): Promise<DocumentRead | null> {
  const [first, second] = data.frames;
  try {
    if (
      !detector ||
      first.width !== second.width ||
      first.height !== second.height ||
      first.width * first.height > 2_000_000 ||
      first.data.buffer === second.data.buffer
    )
      return null;
    const a = lines(await detector.detect(first), first.width, first.height);
    const b = lines(await detector.detect(second), second.width, second.height);
    return matchingDocument(a, b, data.printed);
  } catch {
    return null;
  } finally {
    first.data.fill(0);
    second.data.fill(0);
  }
}

export async function readPassportFrames(
  data: PassportFrames,
  detector: PassportDetector | null,
): Promise<string | null> {
  return (await readPassportDocument(data, detector))?.birthDate ?? null;
}
