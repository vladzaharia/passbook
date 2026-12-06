import { normaliseSetupCode } from './print-code.ts';

/** The pass code's digit colour by theme: the pass-code brand colour (`assets/brands`, QuadCode `code.digitDefault`). */
export const PASS_CODE_DIGIT_DEFAULT = { light: '#0076C3', dark: '#85C4FF' } as const;
/** Least contrast an org's digit colour keeps against its surface; below it the digits take the ink. */
export const PASS_CODE_MIN_CONTRAST = 4.5;

export interface PassCodeRun {
  text: string;
  /** Digits take the digit colour; letters stay ink. */
  digit: boolean;
}

/** An 8-symbol pass code as two groups of four, each as runs of digits and letters; null when it is not one. */
export function passCodeGroups(raw: string): [PassCodeRun[], PassCodeRun[]] | null {
  const code = normaliseSetupCode(raw);
  if (!code) return null;
  const runs = (group: string): PassCodeRun[] => {
    const out: PassCodeRun[] = [];
    for (const ch of group) {
      const digit = ch >= '0' && ch <= '9';
      const last = out[out.length - 1];
      if (last && last.digit === digit) last.text += ch;
      else out.push({ text: ch, digit });
    }
    return out;
  };
  return [runs(code.slice(0, 4)), runs(code.slice(4))];
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** `#rgb` or `#rrggbb` as relative luminance; null for anything else. */
function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1] as string;
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const n = Number.parseInt(full, 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** WCAG contrast ratio of two hex colours; null when either is not one. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The colour the digits take: the org's when it reads at 4.5:1 on the surface, else null (the ink). */
export function passCodeDigitColour(
  orgColour: string | null | undefined,
  surface: string,
): string | null {
  if (!orgColour) return null;
  const ratio = contrastRatio(orgColour, surface);
  return ratio !== null && ratio >= PASS_CODE_MIN_CONTRAST ? orgColour : null;
}
