import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type BaselinePart,
  BaselinePartSchema,
  checkBaselinePart,
  expandBaselineParts,
} from './baseline-parts.ts';
import { blockTexts } from './blocks/kinds.ts';
import { BLOCK_REGIONS } from './blocks/schema.ts';
import { textProblem } from './blocks/scope.ts';
import fixturePart from './fixtures/parts/baseline-fixture.json' with { type: 'json' };
import { layoutScene } from './layout.ts';
import { inputFor, PARTS, REGIONS } from './layout-fixtures.ts';
import type { PrintDesign } from './schema.ts';

const dir = join(import.meta.dirname, 'parts');
const FAMILIES = ['identity', 'admission', 'journeys', 'commerce', 'membership'];
const load = (name: string) =>
  BaselinePartSchema.parse(JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')));
const fixture = BaselinePartSchema.parse(fixturePart);
const parts = new Map([[fixture.id, fixture]]);

const withFrom = (from: object): PrintDesign => {
  const d = structuredClone(REGIONS) as PrintDesign;
  const front = d.formats['card-landscape']?.front;
  if (!front) throw new Error('fixture has no card front');
  delete front.baseline;
  (front as { baselineFrom?: object }).baselineFrom = from;
  return d;
};
const expand = (d: PrintDesign, p = parts, layout = PARTS) => {
  const problems: string[] = [];
  return { design: expandBaselineParts(d, p, layout, problems), problems };
};

describe('baseline part files', () => {
  it('are the five families, named after their id', () => {
    const files = readdirSync(dir)
      .filter((f) => f.startsWith('baseline-'))
      .sort();
    expect(files).toEqual(FAMILIES.map((f) => `baseline-${f}.json`).sort());
    for (const f of FAMILIES) expect(load(`baseline-${f}`).id).toBe(`baseline-${f}`);
  });

  it.each(FAMILIES)('%s passes the baseline checks', (f) => {
    expect(checkBaselinePart(load(`baseline-${f}`))).toEqual([]);
  });

  it.each(FAMILIES)('%s keeps a card front lead to three blocks and the foot to terms', (f) => {
    const p = load(`baseline-${f}`);
    expect(p.regions.lead?.length).toBeLessThanOrEqual(3);
    expect(p.regions.foot?.map((b) => b.id)).toEqual(['terms']);
  });

  it.each(FAMILIES)('%s keeps at most two blocks, holder among them', (f) => {
    const kept = BLOCK_REGIONS.flatMap((r) => load(`baseline-${f}`).regions[r] ?? []).filter(
      (b) => b.keep,
    );
    expect(kept.length).toBeLessThanOrEqual(2);
    expect(kept.map((b) => b.id)).toContain('holder');
  });

  it('keeps the holder block in every family and valid-until where the family has one', () => {
    for (const f of ['identity', 'membership', 'commerce'])
      expect(
        BLOCK_REGIONS.flatMap((r) => load(`baseline-${f}`).regions[r] ?? []).find(
          (b) => b.id === 'valid',
        ),
      ).toMatchObject({ keep: true });
  });

  it('gives one id one kind, one binding and one keep flag across families', () => {
    const seen = new Map<string, string>();
    for (const f of FAMILIES)
      for (const r of BLOCK_REGIONS)
        for (const b of load(`baseline-${f}`).regions[r] ?? []) {
          const shape = JSON.stringify([b.kind, 'text' in b ? b.text : null, b.keep ?? false]);
          expect(seen.get(b.id) ?? shape, `${f}: ${b.id}`).toBe(shape);
          seen.set(b.id, shape);
        }
  });

  it('binds no clock, elapsed time, scan value or bar', () => {
    for (const f of FAMILIES)
      for (const r of BLOCK_REGIONS)
        for (const b of load(`baseline-${f}`).regions[r] ?? [])
          for (const { text } of blockTexts(b)) {
            expect(textProblem(text), `${f} ${b.id}`).toBeNull();
            expect(text, `${f} ${b.id}`).not.toMatch(/\{\{\s*(now|scan|duration|elapsed)/);
            expect(text, `${f} ${b.id}`).not.toMatch(/\|\s*(ago|since|until|left|elapsed)/);
          }
  });
});

describe('checkBaselinePart', () => {
  const part = (regions: BaselinePart['regions']): BaselinePart => ({ id: 'baseline-x', regions });
  const note = (id: string, text = 'x') => ({ id, kind: 'note' as const, text });

  it('accepts a valid part', () =>
    expect(checkBaselinePart(part({ lead: [note('a')] }))).toEqual([]));

  it('refuses a duplicate id, even across regions', () => {
    expect(checkBaselinePart(part({ lead: [note('a')], foot: [note('a')] }))).toEqual([
      expect.stringContaining('used twice'),
    ]);
  });

  it('refuses a kind the region does not allow', () => {
    const code = { id: 'c', kind: 'code' as const, link: 'org-site' as const };
    expect(checkBaselinePart(part({ cutout: [code] }))).toEqual([
      expect.stringContaining('cutout does not allow'),
    ]);
  });

  it('refuses a card front lead of four blocks', () => {
    const lead = ['a', 'b', 'c', 'd'].map((i) => note(i));
    expect(checkBaselinePart(part({ lead }))).toEqual([
      expect.stringContaining('lead: 4 blocks, cap 3'),
    ]);
  });

  it('refuses more than 24 blocks and more than three keep blocks', () => {
    const many = (p: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...note(`${p}${i}`), keep: true as const }));
    const out = checkBaselinePart(
      part({ details: many('d', 4), info: many('i', 8), foot: many('f', 8) }),
    );
    expect(out.some((o) => o.includes('keep blocks'))).toBe(true);
    expect(
      checkBaselinePart(
        part({
          details: many('d', 8),
          info: many('i', 8),
          foot: many('f', 8),
          cutout: [note('z')],
        }),
      ).some((o) => o.includes('cap 24')),
    ).toBe(true);
  });

  it.each([
    ['{{now}}', 'now'],
    ['{{event.start|ago}}', 'ago'],
    ['{{scan.count}}', 'scan'],
    ['{{pass.code}}', 'pass.code'],
  ])('refuses the binding %s', (text, why) => {
    expect(checkBaselinePart(part({ lead: [note('a', text)] }))[0]).toContain(why);
  });
});

describe('baselineFrom', () => {
  it('compiles to the same design and the same scene as the inline form', () => {
    const inline = structuredClone(REGIONS) as PrintDesign;
    const { design, problems } = expand(withFrom({ part: 'baseline-fixture' }));
    expect(problems).toEqual([]);
    expect(design).toEqual(inline);
    for (const size of ['cr80', 'cr80p'] as const)
      expect(layoutScene(inputFor(design, size))).toEqual(layoutScene(inputFor(inline, size)));
  });

  it('drops a part block by id and replaces or appends with the frame baseline', () => {
    const d = withFrom({ part: 'baseline-fixture', drop: ['len'] });
    const front = d.formats['card-landscape']?.front;
    if (front)
      front.baseline = {
        lead: [
          { id: 'leh', kind: 'heading', text: 'Mine' },
          { id: 'new', kind: 'note', text: 'n' },
        ],
      };
    const lead = expand(d).design.formats['card-landscape']?.front?.baseline?.lead;
    expect(lead?.map((b) => b.id)).toEqual(['leh', 'new']);
    expect(lead?.[0]).toMatchObject({ text: 'Mine' });
  });

  it('carries no blocks into a region the frame aliases or leaves out', () => {
    const wide: BaselinePart = {
      ...fixture,
      regions: { ...fixture.regions, foot: [{ id: 'terms', kind: 'terms' }] },
    };
    const out = expand(withFrom({ part: 'baseline-fixture' }), new Map([[wide.id, wide]])).design;
    expect(out.formats['card-landscape']?.front?.baseline?.foot).toBeUndefined();
  });

  describe('a region the frame declares omit', () => {
    const withFoot = (fallback?: Record<string, string>): BaselinePart => ({
      ...fixture,
      regions: { ...fixture.regions, foot: [{ id: 'terms', kind: 'terms' }] },
      ...(fallback ? { fallback } : {}),
    });
    const omitFoot = () => {
      const d = withFrom({ part: 'baseline-fixture' });
      const front = d.formats['card-landscape']?.front;
      if (front) front.regions = { ...front.regions, foot: 'omit' };
      return d;
    };
    const run = (p: BaselinePart) => expand(omitFoot(), new Map([[p.id, p]]));

    it('keeps the part blocks in it so fit reports them omitted', () => {
      const { design, problems } = run(withFoot());
      expect(problems).toEqual([]);
      expect(design.formats['card-landscape']?.front?.baseline?.foot?.map((b) => b.id)).toEqual([
        'terms',
      ]);
    });

    it("sets the frame's omitTo from the part's fallback and keeps the blocks and overrides", () => {
      const d = omitFoot();
      const front = d.formats['card-landscape']?.front;
      if (front) front.baseline = { foot: [{ id: 'terms', kind: 'terms', text: 'Mine' }] };
      const p = withFoot({ foot: 'lead' });
      const { design, problems } = expand(d, new Map([[p.id, p]]));
      const out = design.formats['card-landscape']?.front;
      expect(problems).toEqual([]);
      expect(out?.omitTo).toEqual({ foot: 'lead' });
      expect(out?.baseline?.foot).toEqual([{ id: 'terms', kind: 'terms', text: 'Mine' }]);
      expect(out?.baseline?.lead?.map((b) => b.id)).toEqual(['leh', 'len']);
    });

    it('draws the blocks in the fallback region and reports none, saved list or default', () => {
      const p = withFoot({ foot: 'lead' });
      const design = expand(omitFoot(), new Map([[p.id, p]])).design;
      const events = (blocks?: object) =>
        (layoutScene(inputFor(design, 'cr80', blocks ? { blocks } : {})).fit ?? []).filter(
          (e) => e.event === 'omitted',
        );
      expect(events()).toEqual([]);
      expect(events({ foot: [{ id: 'mine', kind: 'note', text: 'x' }] })).toEqual([]);
      const plain = expand(omitFoot(), new Map([[fixture.id, withFoot()]])).design;
      expect(
        (layoutScene(inputFor(plain, 'cr80')).fit ?? []).filter((e) => e.event === 'omitted'),
      ).toEqual([expect.objectContaining({ block: 'terms', region: 'foot' })]);
    });

    it('reports a fallback region the frame does not draw', () => {
      expect(run(withFoot({ foot: 'info' })).problems).toEqual([
        expect.stringContaining('fallback info has no boxes'),
      ]);
    });
  });

  it('reports an unknown part and a drop the part does not have', () => {
    expect(expand(withFrom({ part: 'baseline-nope' })).problems).toEqual([
      expect.stringContaining('unknown baseline part baseline-nope'),
    ]);
    expect(expand(withFrom({ part: 'baseline-fixture', drop: ['zzz'] })).problems).toEqual([
      expect.stringContaining('drops zzz'),
    ]);
  });
});
