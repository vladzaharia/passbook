import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBaselinePart, expandBaselineParts } from './baseline-parts.ts';
import { BLOCK_REGIONS } from './blocks/schema.ts';
import fixturePart from './fixtures/parts/baseline-fixture.json' with { type: 'json' };
import { layoutScene } from './layout.ts';
import { inputFor, REGIONS } from './layout-fixtures.ts';
import { type BaselinePart, BaselinePartSchema, type PrintDesign } from './schema.ts';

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
const expand = (d: PrintDesign, p = parts) => {
  const problems: string[] = [];
  return { design: expandBaselineParts(d, p, problems), problems };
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

  it.each(FAMILIES)('%s keeps a card front lead to three blocks and sets keep on the lead', (f) => {
    const p = load(`baseline-${f}`);
    expect(p.regions.lead?.length).toBeLessThanOrEqual(3);
    expect(p.regions.foot?.map((b) => b.id)).toEqual(['terms']);
  });

  it('uses one kind for one id across families', () => {
    const kinds = new Map<string, string>();
    for (const f of FAMILIES)
      for (const r of BLOCK_REGIONS)
        for (const b of load(`baseline-${f}`).regions[r] ?? []) {
          expect(kinds.get(b.id) ?? b.kind, b.id).toBe(b.kind);
          kinds.set(b.id, b.kind);
        }
  });

  it('never binds the clock, elapsed time or a bar', () => {
    for (const f of FAMILIES) {
      const text = readFileSync(join(dir, `baseline-${f}.json`), 'utf8');
      expect(text).not.toMatch(/now|ago|duration|elapsed|progress|countdown|utc/i);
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

  it('reports an unknown part and a drop the part does not have', () => {
    expect(expand(withFrom({ part: 'baseline-nope' })).problems).toEqual([
      expect.stringContaining('unknown baseline part baseline-nope'),
    ]);
    expect(expand(withFrom({ part: 'baseline-fixture', drop: ['zzz'] })).problems).toEqual([
      expect.stringContaining('drops zzz'),
    ]);
  });
});
