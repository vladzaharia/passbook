import { BirthDateSchema } from '@/shared/contracts/person-details.ts';

interface Line {
  rawValue: string;
  boundingBox: { x: number; y: number; width: number; height: number };
}

function check(value: string, digit: string) {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const number = code === 60 ? 0 : code >= 65 ? code - 55 : code - 48;
    sum += number * (weights[i % 3] ?? 0);
  }
  return String(sum % 10) === digit;
}

function plausibleExpiry(value: string) {
  const year = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4));
  const days = [31, year % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day > 0 && day <= (days[month - 1] ?? 0);
}

/** Ordinary US TD3 only. The printed full date supplies the century. Never repair OCR errors. */
export function matchesPassport(top: string, bottom: string, printed: string): boolean {
  if (
    top.length !== 44 ||
    bottom.length !== 44 ||
    !/^P<USA[A-Z]+(?:<[A-Z]+)*<<[A-Z]+(?:<[A-Z]+)*<*$/.test(top) ||
    !/^[A-Z0-9]{9}[0-9]USA[0-9]{7}[FM<][0-9]{7}[A-Z0-9<]{14}[0-9<][0-9]$/.test(bottom) ||
    !BirthDateSchema.safeParse(printed).success
  )
    return false;
  const birth = bottom.slice(13, 19);
  const expiry = bottom.slice(21, 27);
  const optional = bottom.slice(28, 42);
  const composite = bottom.slice(0, 10) + bottom.slice(13, 20) + bottom.slice(21, 43);
  return (
    birth === printed.slice(2).replaceAll('-', '') &&
    plausibleExpiry(expiry) &&
    check(bottom.slice(0, 9), bottom.charAt(9)) &&
    check(birth, bottom.charAt(19)) &&
    check(expiry, bottom.charAt(27)) &&
    (check(optional, bottom.charAt(42)) ||
      (optional === '<'.repeat(14) && bottom.charAt(42) === '<')) &&
    check(composite, bottom.charAt(43))
  );
}

function lines(frame: readonly Line[], width: number, height: number) {
  if (frame.length !== 2) return null;
  const [first, second] = [...frame].sort((a, b) => a.boundingBox.y - b.boundingBox.y);
  if (!first || !second) return null;
  const a = first.boundingBox;
  const b = second.boundingBox;
  for (const box of [a, b]) {
    if (
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
      box.x <= 0 ||
      box.y <= 0 ||
      box.x + box.width >= width ||
      box.y + box.height >= height ||
      box.width < 440 ||
      box.height < 12 ||
      box.width / box.height < 16 ||
      box.width / box.height > 48
    )
      return null;
  }
  if (
    a.y + a.height > b.y ||
    b.y - a.y > a.height * 2.5 ||
    Math.abs(a.x - b.x) > a.width / 44 ||
    Math.abs(a.width - b.width) > a.width / 44
  )
    return null;
  return [first.rawValue, second.rawValue] as const;
}

/** Only the administrator-entered date can leave the optical worker. */
export function passportDate(
  first: readonly Line[],
  second: readonly Line[],
  width: number,
  height: number,
  printed: string,
): string | null {
  const a = lines(first, width, height);
  const b = lines(second, width, height);
  return a && b && a[0] === b[0] && a[1] === b[1] && matchesPassport(a[0], a[1], printed)
    ? printed
    : null;
}

export interface PassportFrames {
  frames: [ImageData, ImageData];
  printed: string;
}

export interface PassportDetector {
  detect(image: ImageData): Promise<readonly Line[]>;
}

export async function readPassportFrames(
  data: PassportFrames,
  local?: new () => PassportDetector,
): Promise<string | null> {
  const [first, second] = data.frames;
  try {
    if (
      !local ||
      first.width !== second.width ||
      first.height !== second.height ||
      first.width * first.height > 2_000_000 ||
      first.data.buffer === second.data.buffer
    )
      return null;
    const detector = new local();
    const a = await detector.detect(first);
    const b = await detector.detect(second);
    return passportDate(a, b, first.width, first.height, data.printed);
  } catch {
    return null;
  } finally {
    first.data.fill(0);
    second.data.fill(0);
  }
}
