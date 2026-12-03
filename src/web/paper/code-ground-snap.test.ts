// The ground rule judges the stroke that is drawn: whole dots at 300 dpi, never the declared width.
import { describe, expect, it } from 'vitest';
import { patternLoad } from '../../passkit/print/check-ground.ts';
import { DOT_MM } from '../../passkit/print/check-types.ts';
import { GROUND_MAX_COVERAGE, lineDots } from '../../passkit/print/ground-rule.ts';
import { build, issues, type Setup, sceneOf, WORST_CODE } from './code-ground-fixtures.ts';

const MODULE_MM = 15 * DOT_MM;
// Twenty lines of 0.04 mm: 9 % counted unsnapped, 20 % drawn as one dot (0.085 mm).
const thin: Setup = {
  size: 'half',
  format: 'half',
  dots: 15,
  line: 0.04 / MODULE_MM,
  opacity: 0.1,
  ground: 'well',
  lines: 20,
};

const strokes = (node: unknown, out: number[] = []): number[] => {
  if (Array.isArray(node)) for (const n of node) strokes(n, out);
  else if (node && typeof node === 'object') {
    const o = node as { type?: string; stroke?: { width: number } };
    if (o.type === 'path' && o.stroke) out.push(o.stroke.width);
    for (const v of Object.values(o)) strokes(v, out);
  }
  return out;
};

describe('the coverage is counted at the drawn width', () => {
  it('refuses a 0.04 mm line that draws as a whole dot and passes the cap only unsnapped', () => {
    const { lines } = build(thin);
    const gap = 6;
    const unsnapped = (20 * 100 * 0.04 * ((gap * 0.7) / 100) * ((gap * 0.7) / 100)) / (gap * gap);
    expect(unsnapped).toBeLessThan(GROUND_MAX_COVERAGE);
    expect(patternLoad(lines, gap).coverage).toBeGreaterThan(GROUND_MAX_COVERAGE);
    expect(
      issues(thin)
        .map((i) => i.detail)
        .join(' '),
    ).toMatch(/together cover/);
  });
  it('draws the width the rule used', () => {
    const { lines } = build(thin);
    const used = patternLoad(lines, 6).line;
    const drawn = strokes(
      sceneOf({ ...thin, lines: 6, line: 0.04 / MODULE_MM }, 'colour', WORST_CODE),
    );
    expect(used).toBeCloseTo(lineDots(0.04) * DOT_MM, 9);
    expect(drawn.length).toBeGreaterThan(0);
    for (const w of drawn) expect(w).toBeCloseTo(used, 9);
  });
});
