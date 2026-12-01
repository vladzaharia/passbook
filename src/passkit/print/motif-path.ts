/** Scales SVG path data from a motif's 100 × 100 frame to millimetres (01 2.6.2). Pure. */

/** Arguments per command, and which of them are lengths that scale (arc flags and rotation do not). */
const ARITY: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};
const NOT_LENGTH = new Set([2, 3, 4]);

const round = (n: number) => String(Math.round(n * 1000) / 1000);

/** Every coordinate and radius multiplied by `k`; relative and absolute commands scale alike. */
export function scalePath(d: string, k: number): string {
  const out: string[] = [];
  let cmd = '';
  let i = 0;
  for (const [tok] of d.matchAll(/[A-Za-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)) {
    if (/[A-Za-z]/.test(tok)) {
      cmd = tok.toUpperCase();
      i = 0;
      out.push(tok);
      continue;
    }
    const arity = ARITY[cmd] ?? 0;
    const flag = cmd === 'A' && NOT_LENGTH.has(i % 7);
    out.push(flag ? tok : round(Number(tok) * k));
    i = arity ? (i + 1) % arity : 0;
  }
  return out.join(' ');
}
