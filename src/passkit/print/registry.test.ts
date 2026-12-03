import { describe, expect, it } from 'vitest';
import alternate from './fixtures/designs/fixture-alternate/design.json' with { type: 'json' };
import signature from './fixtures/designs/fixture-signature/design.json' with { type: 'json' };
import { defaultDesign, designsFor, printContext, resolveId } from './registry.ts';
import { resolveDesigns } from './resolve.ts';
import { type PrintDesignInput, PrintDesignSchema } from './schema.ts';

const half = { half: { front: { slots: [] } } };
const extra = (id: string, d: Record<string, unknown>) =>
  PrintDesignSchema.parse({
    id,
    name: id,
    fits: { kinds: ['admission'] },
    formats: half,
    ...d,
  } as PrintDesignInput);

const designs = resolveDesigns([
  PrintDesignSchema.parse(signature),
  PrintDesignSchema.parse(alternate),
  extra('zz-sibling', {
    offers: [],
    rank: 90,
    fits: { kinds: ['admission'], blueprints: ['other-blueprint'] },
  }),
  extra('aa-plain', { rank: 5 }),
  extra('bb-plain', { rank: 5 }),
  extra('only-other', {
    rank: 0,
    fits: { kinds: ['admission'], blueprints: ['other-blueprint'], only: true },
  }),
  extra('needs-mrz', { rank: 0, fits: { kinds: ['admission'], needs: ['mrz'] } }),
  extra('membership', { rank: 0, fits: { kinds: ['membership'] } }),
]).designs;

const ids = (q: Parameters<typeof designsFor>[0]) => designsFor(q, designs).map((d) => d.id);

describe('registry', () => {
  it('ranks the signature, its offers, sibling signatures, then the rest by rank and id', () => {
    expect(
      ids({ kind: 'admission', size: 'half', blueprint: 'fixture-blueprint', has: ['photo'] }),
    ).toEqual(['fixture-signature', 'fixture-alternate', 'zz-sibling', 'aa-plain', 'bb-plain']);
  });

  it('drops offers and designs that do not fit the size, kind, needs or blueprint', () => {
    expect(ids({ kind: 'admission', size: 'half', blueprint: 'fixture-blueprint' })).toEqual([
      'fixture-signature',
      'zz-sibling',
      'aa-plain',
      'bb-plain',
    ]);
    expect(
      ids({ kind: 'admission', size: 'cr80', blueprint: 'fixture-blueprint', has: ['photo'] }),
    ).toEqual(['fixture-signature', 'fixture-alternate']);
    expect(
      ids({ kind: 'admission', size: 'half', blueprint: 'other-blueprint', has: ['mrz'] }),
    ).toEqual([
      'zz-sibling',
      'fixture-signature',
      'needs-mrz',
      'only-other',
      'aa-plain',
      'bb-plain',
    ]);
    expect(ids({ kind: 'membership', size: 'a4' })).toEqual([]);
  });

  it('finds the default per kind and format, and resolves aliases', () => {
    expect(defaultDesign('admission', 'cr80', designs)?.id).toBe('fixture-signature');
    expect(defaultDesign('admission', 'half', designs)).toBeUndefined();
    expect(resolveId('fixture-old', designs)).toBe('fixture-alternate');
    expect(resolveId('fixture-signature', designs)).toBe('fixture-signature');
    expect(resolveId('gone', designs)).toBeUndefined();
  });

  it('builds the check context from the generated motifs and parts', () => {
    const ctx = printContext();
    expect([...ctx.motifs].sort()).toEqual([
      'aurora',
      'bar',
      'beams',
      'calendar-rings',
      'entrance-plan',
      'guilloche',
      'linked-rings',
      'phone-frame',
      'rosette',
      'route-arc',
      'ruled',
      'ruled-dot',
      'ruled-paper',
      'seat-map',
      'site-plan',
      'street-map',
      'sunburst',
      'towers',
    ]);
    expect(ctx.parts.size).toBe(0);
  });
});
