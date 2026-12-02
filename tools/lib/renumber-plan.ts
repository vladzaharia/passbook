// Pure planning for tools/renumber-migrations.ts: which added migrations move, and how references to them change.
export interface Rename {
  from: string;
  to: string;
}

const numberOf = (name: string): number | null => {
  const m = /^(\d{4})_/.exec(name);
  return m ? Number(m[1]) : null;
};
const pad = (n: number): string => String(n).padStart(4, '0');

/**
 * Every added migration numbered at or below the base's highest moves above it, in the order it had.
 * Added files already above the base's max keep their number.
 */
export function planRenumber(baseNames: string[], added: string[]): Rename[] {
  const max = Math.max(0, ...baseNames.map((n) => numberOf(n) ?? 0));
  const low = added
    .filter((n) => (numberOf(n) ?? Number.POSITIVE_INFINITY) <= max)
    .sort((a, b) => a.localeCompare(b));
  const taken = added.map((n) => numberOf(n)).filter((n): n is number => n !== null && n > max);
  let next = Math.max(max, ...taken);
  return low.map((from) => ({ from, to: `${pad(++next)}${from.slice(4)}` }));
}

/**
 * Rewrites references to a renamed migration in a file the branch changed: the file name, `(0393)`, `'0393 on`,
 * and `number(m) < 393` / `<= 393`. The bare-number forms skip a number the base also uses, which would be ambiguous.
 */
export function rewriteReferences(text: string, renames: Rename[], baseNames: string[]): string {
  const inBase = new Set(baseNames.map((n) => n.slice(0, 4)));
  let out = text;
  for (const { from, to } of renames) {
    out = out.split(from).join(to);
    const a = from.slice(0, 4);
    const b = to.slice(0, 4);
    if (inBase.has(a)) continue;
    const n = String(Number(a));
    out = out
      .replaceAll(`(${a})`, `(${b})`)
      .replaceAll(`'${a} on`, `'${b} on`)
      .replace(new RegExp(`(number\\(m\\) *<=? *)${n}\\b`, 'g'), `$1${Number(b)}`);
  }
  return out;
}
