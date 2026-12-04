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
    expect(added(omit('strip', 'stub', 'foot'))).toEqual([]);
  });

  it('a taller strip, a half and a page are refused', () => {
    expect(added(omit('strip', 'atb', 'foot')).join()).toContain('PRINT_REGION_OMIT');
    expect(added(omit('half', 'half-letter', 'foot')).join()).toContain('PRINT_REGION_OMIT');
    expect(added(omit('page', 'letter', 'foot')).join()).toContain('PRINT_REGION_OMIT');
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

  it('a keep baseline block in an omitted region raises an issue', () => {
    const d = omit('strip', 'stub', 'foot');
    for (const f of [
      d.formats.strip?.front,
      (d.formats.strip as never as { sizes: Record<string, Frame> }).sizes.stub,
    ] as Frame[])
      f.baseline = { ...f.baseline, foot: [B({ id: 'k', kind: 'note', text: 'x', keep: true })] };
    expect(added(d).join()).toContain('PRINT_REGION_OMIT');
  });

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
});
