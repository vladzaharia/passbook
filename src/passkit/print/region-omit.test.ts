import { describe, expect, it } from 'vitest';
import { PRINT_DESIGNS } from '../../generated/print-designs.ts';
import { B } from './blocks/fit-fixtures.ts';
import { findings, keepIds } from './blocks/worst-case.ts';
import { checkDesign } from './check.ts';
import { layoutScene } from './layout.ts';
import { inputFor } from './layout-fixtures.ts';
import type { Frame, PrintDesign } from './schema.ts';

const LEDGER = PRINT_DESIGNS.find((d) => d.id === 'ledger') as PrintDesign;
const codes = (d: PrintDesign) => checkDesign(d).map((i) => `${i.code}@${i.at}`);
const base = codes(LEDGER);

/** The ledger with `region` omitted in one frame: its slot goes, `regions` says `omit`. */
function omit(format: 'strip' | 'half' | 'page', size: string, region: string): PrintDesign {
  const d = structuredClone(LEDGER) as PrintDesign;
  const fm = d.formats[format] as unknown as { front: Frame; sizes?: Record<string, Frame> };
  const f = fm.sizes?.[size] ?? fm.front;
  f.slots = (f.slots ?? []).filter((s) => !(s.type === 'region' && s.region === region));
  f.regions = { ...f.regions, [region]: 'omit' };
  return d;
}
const added = (d: PrintDesign) => codes(d).filter((c) => !base.includes(c));

describe('region omit (6E5)', () => {
  it('a strip frame at stub may omit a region and parity still holds', () => {
    expect(added(omit('strip', 'stub', 'info'))).toEqual([]);
  });

  it('a taller strip, a half and a page are refused', () => {
    expect(added(omit('strip', 'dl', 'info')).join()).toContain('PRINT_REGION_OMIT');
    expect(added(omit('half', 'half-letter', 'info')).join()).toContain('PRINT_REGION_OMIT');
    expect(added(omit('page', 'letter', 'info')).join()).toContain('PRINT_REGION_OMIT');
  });

  it('the body region is refused', () => {
    expect(added(omit('strip', 'stub', 'details')).join()).toContain('PRINT_REGION_OMIT');
  });

  it('any other difference between sizes still fires PRINT_REGION_SIZES', () => {
    const d = omit('strip', 'stub', 'lead');
    const f = (d.formats.strip as { sizes: Record<string, Frame> }).sizes.stub as Frame;
    f.regions = { ...f.regions, info: 'none' };
    expect(added(d).join()).toContain('PRINT_REGION_SIZES');
  });

  const baseline = (d: PrintDesign, region: string, blocks: unknown[]) => {
    const strip = d.formats.strip as unknown as { front: Frame; sizes: Record<string, Frame> };
    for (const f of [strip.front, strip.sizes.stub as Frame])
      f.baseline = { ...f.baseline, [region]: blocks } as Frame['baseline'];
  };

  it('a keep baseline block in an omitted region raises an issue', () => {
    const d = omit('strip', 'stub', 'info');
    baseline(d, 'info', [B({ id: 'k', kind: 'note', text: 'x', keep: true })]);
    expect(added(d).join()).toContain('PRINT_REGION_OMIT');
  });

  it('stub omitting a region against another size leaving it none fires PRINT_REGION_SIZES', () => {
    const d = omit('strip', 'stub', 'foot');
    const strip = d.formats.strip as unknown as { front: Frame; sizes: Record<string, Frame> };
    for (const [k, f] of Object.entries({ ...strip.sizes, front: strip.front })) {
      if (k === 'stub') continue;
      f.slots = (f.slots ?? []).filter((s) => !(s.type === 'region' && s.region === 'foot'));
      f.regions = { ...f.regions, foot: 'none' };
    }
    expect(added(d).join()).toContain('PRINT_REGION_SIZES');
  });

  it('omit at a size that cannot take it is PRINT_REGION_OMIT at that size', () => {
    const d = omit('strip', 'dl', 'info');
    expect(codes(d).some((c) => c.startsWith('PRINT_REGION_OMIT@') && c.includes('/dl/'))).toBe(
      true,
    );
    expect(added(omit('strip', 'stub', 'info')).join()).not.toContain('PRINT_REGION_OMIT');
  });

  it.each(['terms', 'logo', 'code'] as const)(
    'a %s baseline block in an omitted region is refused',
    (kind) => {
      const d = omit('strip', 'stub', 'info');
      baseline(d, 'info', [
        B(kind === 'code' ? { id: 'r', kind, link: 'org-site' } : { id: 'r', kind }),
      ]);
      expect(added(d).join()).toContain('PRINT_REGION_OMIT');
    },
  );

  it('blocks of an omitted region give one omitted event each and no items', () => {
    const d = omit('strip', 'stub', 'foot');
    const blocks = {
      foot: [
        B({ id: 'own-1', kind: 'note', text: 'Terms' }),
        B({ id: 'own-2', kind: 'note', text: 'More' }),
      ],
    };
    const scene = layoutScene(inputFor(d, 'stub', { blocks, faces: 'front' }));
    const ev = (scene.fit ?? []).filter((e) => e.event === 'omitted');
    expect(ev.map((e) => e.block)).toEqual(['own-1', 'own-2']);
    expect(ev.every((e) => e.region === 'foot' && e.size === 'stub')).toBe(true);
    expect((scene.fit ?? []).some((e) => e.event === 'dropped' && e.block.startsWith('own-'))).toBe(
      false,
    );
    expect(JSON.stringify(scene.pages)).not.toContain('Terms');
    // another size draws them
    const atb = layoutScene(inputFor(d, 'atb', { blocks, faces: 'front' }));
    expect((atb.fit ?? []).filter((e) => e.event === 'omitted')).toEqual([]);
    expect(JSON.stringify(atb.pages)).toContain('Terms');
  });

  it('an org keep block in an omitted region is PAPER_BLOCK_KEEP', () => {
    const keep = B({ id: 'own-k', kind: 'note', text: 'Must', keep: true });
    const d = omit('strip', 'stub', 'foot');
    const scene = layoutScene(inputFor(d, 'stub', { blocks: { foot: [keep] }, faces: 'front' }));
    const out = findings({ size: 'stub', events: scene.fit ?? [] }, keepIds([keep]));
    expect(out.map((f) => f.code)).toEqual(['PAPER_BLOCK_KEEP']);
  });

  it('banner at the stub size reports its default info blocks omitted, not dropped silently', () => {
    const banner = PRINT_DESIGNS.find((d) => d.id === 'banner') as PrintDesign;
    const scene = layoutScene(inputFor(banner, 'stub', { faces: 'front' }));
    const ev = (scene.fit ?? []).filter((e) => e.event === 'omitted' && e.region === 'info');
    expect(ev.map((e) => e.block)).toEqual(['address', 'bring', 'help']);
  });
});

describe('omitTo and the size check', () => {
  const stubOf = (d: PrintDesign) =>
    (d.formats.strip as unknown as { sizes: Record<string, Frame> }).sizes.stub as Frame;
  const bodies = (d: PrintDesign) => added(d).filter((c) => c.startsWith('PRINT_REGION_OMIT'));

  it('omitTo to a region the frame draws is accepted', () => {
    const d = omit('strip', 'stub', 'info');
    stubOf(d).omitTo = { info: 'lead' };
    expect(bodies(d)).toEqual([]);
  });

  it('omitTo to a region the frame does not draw fails', () => {
    const d = omit('strip', 'stub', 'info');
    stubOf(d).omitTo = { info: 'cutout' };
    expect(added(d).join()).toContain('PRINT_REGION_OMIT');
  });

  it('omitTo to an omitted region fails', () => {
    const d = omit('strip', 'stub', 'info');
    const f = stubOf(d);
    f.slots = (f.slots ?? []).filter((s) => !(s.type === 'region' && s.region === 'lead'));
    f.regions = { ...f.regions, lead: 'omit' };
    f.omitTo = { info: 'lead' };
    expect(added(d).join()).toContain('PRINT_REGION_OMIT');
  });

  it('an omitTo cycle fails', () => {
    const d = omit('strip', 'stub', 'info');
    const f = stubOf(d);
    f.slots = (f.slots ?? []).filter((s) => !(s.type === 'region' && s.region === 'lead'));
    f.regions = { ...f.regions, lead: 'omit' };
    f.omitTo = { info: 'lead', lead: 'info' };
    expect(
      checkDesign(d)
        .map((i) => i.detail)
        .join(),
    ).toContain('cycle');
  });

  it('omitTo for a region the frame does not omit fails', () => {
    const d = omit('strip', 'stub', 'info');
    stubOf(d).omitTo = { foot: 'lead' };
    expect(added(d).join()).toContain('PRINT_REGION_OMIT');
  });

  it('an omitted region whose list differs from another size fires PRINT_REGION_SIZES', () => {
    const d = omit('strip', 'stub', 'info');
    const strip = d.formats.strip as unknown as { front: Frame; sizes: Record<string, Frame> };
    const set = (f: Frame, text: string) => {
      f.baseline = {
        ...f.baseline,
        info: [B({ id: 'i', kind: 'note', text })],
      } as Frame['baseline'];
    };
    set(strip.front, 'a');
    set(stubOf(d), 'b');
    expect(added(d).join()).toContain('PRINT_REGION_SIZES');
  });
});
