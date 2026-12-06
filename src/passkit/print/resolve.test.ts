import { describe, expect, it } from 'vitest';
import { resolveDesigns } from './resolve.ts';
import { type PrintDesignInput, PrintDesignSchema } from './schema.ts';

const text = (id: string, colour = 'ink') => ({
  id,
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour,
  box: { l: 4, t: 4, w: 40, h: 8 },
});
const parse = (d: Record<string, unknown>) =>
  PrintDesignSchema.parse({
    name: 'D',
    fits: { kinds: ['admission'] },
    formats: {},
    ...d,
  } as PrintDesignInput);

describe('resolveDesigns', () => {
  it('merges frames by slot id, drops slots and keeps its own identity', () => {
    const base = parse({
      id: 'base',
      rank: 10,
      mono: 'native',
      palette: { bg: 'pass.bg', fg: 'pass.fg' },
      options: [{ id: 'band', values: ['wide', 'thin'], default: 'wide' }],
      formats: {
        half: { front: { slots: [text('a'), text('b'), text('c')] } },
        page: { front: { slots: [text('p')] } },
      },
    });
    const child = parse({
      id: 'child',
      extends: 'base',
      palette: { fg: '#ffffff' },
      formats: { half: { front: { slots: [text('b', 'fg'), text('d')], drop: ['c'] } } },
    });
    const { designs, issues } = resolveDesigns([child, base]);
    expect(issues).toEqual([]);
    const out = designs[0];
    expect(out?.extends).toBeUndefined();
    expect(out?.rank).toBe(50);
    expect(out?.mono).toBe('native');
    expect(out?.palette).toEqual({ bg: 'pass.bg', fg: '#ffffff' });
    expect(out?.options?.[0]?.id).toBe('band');
    const slots = out?.formats.half?.front?.slots ?? [];
    expect(slots.map((s) => s.id)).toEqual(['a', 'b', 'd']);
    expect(slots[1]?.type === 'text' && slots[1].colour).toBe('fg');
    expect(out?.formats.page?.front?.slots?.[0]?.id).toBe('p');
  });

  it('a child that omits a region keeps the base part blocks and merges omitTo', () => {
    const region = (r: string) => ({
      id: `r-${r}`,
      type: 'region',
      region: r,
      boxes: [{ l: 1, t: 1, w: 10, h: 10 }],
      base: 7,
      max: 7,
    });
    const base = parse({
      id: 'base',
      formats: {
        half: {
          front: {
            slots: [region('info')],
            baselineFrom: { part: 'baseline-journeys' },
            omitTo: { foot: 'details' },
          },
        },
      },
    });
    const child = parse({
      id: 'child',
      extends: 'base',
      formats: { half: { front: { regions: { info: 'omit' }, omitTo: { info: 'details' } } } },
    });
    const { designs } = resolveDesigns([child, base]);
    const front = designs[0]?.formats.half?.front;
    expect(front?.baselineFrom?.skip).toBeUndefined();
    expect(front?.omitTo).toEqual({ foot: 'details', info: 'details' });
    expect(front?.slots?.some((s) => s.type === 'region' && s.region === 'info')).toBe(false);
  });

  it('does not let a base size frame shadow a redrawn front', () => {
    const base = parse({
      id: 'base',
      formats: {
        half: { front: { slots: [text('a')] }, sizes: { 'half-letter': { slots: [text('g')] } } },
      },
    });
    const child = parse({
      id: 'child',
      extends: 'base',
      formats: { half: { front: { slots: [text('f2')] } } },
    });
    const out = resolveDesigns([child, base]).designs[0];
    expect(out?.formats.half?.sizes).toBeUndefined();
    const keep = parse({ id: 'keep', extends: 'base', formats: { half: { sizes: {} } } });
    expect(
      resolveDesigns([keep, base]).designs[0]?.formats.half?.sizes?.['half-letter'],
    ).toBeDefined();
  });

  it('reports a missing base, a cycle and an unknown drop', () => {
    const lost = parse({ id: 'lost', extends: 'nowhere' });
    const a = parse({ id: 'a', extends: 'b' });
    const b = parse({ id: 'b', extends: 'a' });
    const drop = parse({
      id: 'drop',
      extends: 'lost',
      formats: { half: { front: { drop: ['zzz'] } } },
    });
    const codes = resolveDesigns([lost, a, b, drop]).issues.map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining(['PRINT_EXTENDS', 'PRINT_EXTENDS_CYCLE', 'PRINT_DROP']),
    );
  });
});
