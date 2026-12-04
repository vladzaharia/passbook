import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BaselinePartSchema, expandBaselineParts } from './baseline-parts.ts';
import { BLOCK_REGIONS, type Block } from './blocks/schema.ts';
import { checkDesign } from './check.ts';
import { facesOf } from './frames.ts';
import { layoutScene } from './layout.ts';
import { inputFor, PARTS, REGIONS } from './layout-fixtures.ts';
import { resolveDesigns } from './resolve.ts';
import { type Frame, type PrintDesign, PrintDesignSchema, PrintPartSchema } from './schema.ts';

const FAMILIES = ['identity', 'admission', 'journeys', 'commerce', 'membership'];
const dir = join(import.meta.dirname, 'parts');
const part = (f: string) =>
  BaselinePartSchema.parse(JSON.parse(readFileSync(join(dir, `baseline-${f}.json`), 'utf8')));
const all = new Map(FAMILIES.map((f) => [`baseline-${f}`, part(f)]));

/** The fixture design with every frame reading `from` and no baseline of its own. */
function usingPart(from: object): PrintDesign {
  const d = structuredClone(REGIONS) as PrintDesign;
  for (const { frame } of facesOf(d)) {
    delete frame.baseline;
    frame.baselineFrom = from as Frame['baselineFrom'];
  }
  return d;
}
const expandAll = (d: PrintDesign) => {
  const problems: string[] = [];
  return { design: expandBaselineParts(d, all, PARTS, problems), problems };
};

describe.each(FAMILIES)('baseline-%s in the fixture frames', (f) => {
  const from = { part: `baseline-${f}` };

  it('expands into every frame and passes the design checks', () => {
    const { design, problems } = expandAll(usingPart(from));
    expect(problems).toEqual([]);
    expect(
      checkDesign(design, { motifs: new Set(['rosette']), parts: PARTS }).filter(
        (i) => i.severity !== 'warning',
      ),
    ).toEqual([]);
    const lead = facesOf(design).find((x) => x.size === 'cr80' && x.face === 'front')?.frame
      .baseline?.lead;
    expect(lead?.map((b) => b.id)).toEqual(part(f).regions.lead?.map((b) => b.id));
  });

  it('is byte-equal on a second expansion', () => {
    expect(JSON.stringify(expandAll(usingPart(from)).design)).toBe(
      JSON.stringify(expandAll(usingPart(from)).design),
    );
  });

  it('never drops a kept block at worst-case values', () => {
    const { design } = expandAll(usingPart(from));
    const long = 'Wolfeschlegelsteinhausenbergerdorff Wolfeschlegelsteinhausen';
    const keep = BLOCK_REGIONS.flatMap((r) => part(f).regions[r] ?? [])
      .filter((b: Block) => b.keep)
      .map((b) => b.id);
    expect(keep.length).toBeGreaterThan(0);
    for (const { size } of new Map(facesOf(design).map((x) => [x.size, x])).values()) {
      const base = inputFor(design, size);
      const scene = layoutScene({
        ...base,
        content: {
          ...base.content,
          roles: {
            ...base.content.roles,
            holder: long,
            venue: long,
            address: long,
            seat: long,
            type: long,
          },
          fields: Object.fromEntries(
            ['company', 'zone', 'host', 'gate', 'party', 'reward', 'plate', 'number', 'offer'].map(
              (k) => [k, long],
            ),
          ),
          extras: [{ label: 'Extra', text: long }],
        },
      });
      const dropped = (scene.fit ?? []).filter((e) => e.event === 'dropped').map((e) => e.block);
      for (const id of keep) expect(dropped, `${f} ${id} at ${size}`).not.toContain(id);
    }
  });
});

describe('baselineFrom with extends', () => {
  const frame = (slots: object[], extra: object = {}) => ({ slots, ...extra });
  const region = (id: string, r: string) => ({
    id,
    type: 'region',
    region: r,
    boxes: [{ l: 0, t: 0, w: 50, h: 20 }],
    base: 8,
    max: 10,
  });
  const design = (id: string, front: object, base?: string) =>
    PrintDesignSchema.parse({
      id,
      name: id,
      ...(base ? { extends: base } : {}),
      fits: { kinds: ['admission'] },
      formats: { 'card-landscape': { front } },
    });
  const baseFront = frame([region('r-lead', 'lead'), region('r-details', 'details')], {
    baselineFrom: { part: 'baseline-identity' },
  });
  const run = (child: PrintDesign) => {
    const base = design('base', baseFront);
    const merged = resolveDesigns([child, base]).designs.find((d) => d.id === child.id);
    if (!merged) throw new Error('no design');
    return expandAll(merged).design.formats['card-landscape']?.front?.baseline ?? {};
  };

  it('keeps the part for regions the child leaves alone', () => {
    const out = run(design('child', frame([]), 'base'));
    expect(out.details?.length).toBeGreaterThan(0);
    expect(out.lead?.[0]?.id).toBe('holder');
  });

  it('gives a redrawn region none of the part, as an inline baseline would', () => {
    const out = run(design('child', frame([region('r-details2', 'details')]), 'base'));
    expect(out.details).toBeUndefined();
    expect(out.lead?.length).toBeGreaterThan(0);
  });

  it('replaces the base part with the child inline baseline', () => {
    const own = { id: 'a', kind: 'note', text: 'a' };
    const out = run(design('child', frame([], { baseline: { lead: [own] } }), 'base'));
    expect(out.lead?.map((b) => b.id)).toEqual(['a']);
    expect(out.details).toBeUndefined();
  });

  it('replaces a base inline baseline with the child part, merging nothing of the base', () => {
    const base = design(
      'base',
      frame([region('r-lead', 'lead')], {
        baseline: { lead: [{ id: 'x', kind: 'note', text: 'x' }] },
      }),
    );
    const child = design(
      'child',
      frame([], { baselineFrom: { part: 'baseline-identity' } }),
      'base',
    );
    const merged = resolveDesigns([child, base]).designs.find((d) => d.id === 'child');
    const lead =
      merged && expandAll(merged).design.formats['card-landscape']?.front?.baseline?.lead;
    expect(lead?.map((b) => b.id)).toEqual(['holder', 'role', 'valid']);
  });

  it('counts region slots that come from a layout part', () => {
    const layout = PrintPartSchema.parse({
      id: 'two-regions',
      slots: [region('p-lead', 'lead'), region('p-info', 'info')],
    });
    const d = design('viaparts', {
      parts: [{ part: 'two-regions', box: { l: 0, t: 0, w: 50, h: 40 } }],
      baselineFrom: { part: 'baseline-identity' },
    });
    const problems: string[] = [];
    const out = expandBaselineParts(d, all, new Map([[layout.id, layout]]), problems);
    const b = out.formats['card-landscape']?.front?.baseline ?? {};
    expect(Object.keys(b).sort()).toEqual(['info', 'lead']);
  });
});
