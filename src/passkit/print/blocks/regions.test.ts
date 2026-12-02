import { describe, expect, it } from 'vitest';
import { PrintDesignSchema } from '../schema.ts';
import {
  allowedKinds,
  blockCap,
  defaultOverflow,
  overflowTargets,
  REGION_CELLS,
  regionStock,
} from './regions.ts';
import { BLOCK_KINDS, BLOCK_REGIONS } from './schema.ts';

describe('region policy', () => {
  it('names the block kinds in one place', () => {
    expect(BLOCK_KINDS).toEqual([
      'heading',
      'note',
      'field',
      'divider',
      'spacer',
      'list',
      'chips',
      'columns',
      'terms',
      'logo',
      'image',
      'code',
    ]);
    expect(allowedKinds('details', 'half')).toEqual(BLOCK_KINDS);
  });

  it('declares every region on every stock', () => {
    for (const cells of Object.values(REGION_CELLS))
      expect(Object.keys(cells).sort()).toEqual([...BLOCK_REGIONS].sort());
  });

  it('maps format and face to a stock', () => {
    expect(regionStock('card-landscape', 'front')).toBe('card-front');
    expect(regionStock('card-portrait', 'solo')).toBe('card-solo');
    expect(regionStock('strip', 'front')).toBe('strip');
  });

  it('caps a card front lead at 3 and the rest at 8', () => {
    expect(blockCap('lead', 'card-front')).toBe(3);
    expect(blockCap('lead', 'half')).toBe(8);
    expect(blockCap('details', 'card-front')).toBe(8);
  });

  it('overflows forward only', () => {
    expect(overflowTargets('lead')).toEqual(['details', 'info', 'foot', 'drop']);
    expect(overflowTargets('info')).toEqual(['foot', 'drop']);
    expect(overflowTargets('stub')).toEqual(['details', 'info', 'foot', 'drop']);
    expect(overflowTargets('cutout')).toEqual(['drop']);
    expect(defaultOverflow('foot')).toBe('drop');
    expect(defaultOverflow('details')).toBe('info');
  });
});

describe('the region slot and frame baseline', () => {
  const region = (more: object = {}) => ({
    id: 'r',
    type: 'region',
    region: 'details',
    boxes: [{ l: 4, t: 4, w: 30, h: 20 }],
    base: 8,
    max: 10,
    ...more,
  });
  const design = (slot: object, frame: object = {}) => ({
    id: 'demo',
    name: 'Demo',
    fits: { kinds: ['admission'] },
    formats: { half: { front: { slots: [slot], ...frame } } },
  });
  const parses = (v: unknown) => PrintDesignSchema.safeParse(v).success;

  it('takes several boxes, up to 8', () => {
    const box = { l: 4, t: 4, w: 30, h: 20 };
    expect(parses(design(region({ boxes: [box, box, box] })))).toBe(true);
    expect(parses(design(region({ boxes: Array(9).fill(box) })))).toBe(false);
    expect(parses(design(region({ boxes: [] })))).toBe(false);
  });

  it('refuses a `box`, a max below base, a repeated allow and an off-scale size', () => {
    expect(parses(design(region({ box: { l: 1, t: 1, w: 5, h: 5 } })))).toBe(false);
    expect(parses(design(region({ base: 10, max: 8 })))).toBe(false);
    expect(parses(design(region({ allow: ['note', 'note'] })))).toBe(false);
    expect(parses(design(region({ base: 9 })))).toBe(false);
  });

  it('refuses a kind that is not a block kind and a block count over 8', () => {
    expect(parses(design(region({ allow: ['video'] })))).toBe(false);
    expect(parses(design(region({ blocks: 9 })))).toBe(false);
    expect(parses(design(region({ blocks: 8, allow: ['note', 'field'] })))).toBe(true);
  });

  it('takes aliases, none and a baseline on the frame', () => {
    const frame = {
      regions: { stub: 'details', cutout: 'none' },
      baseline: { details: [{ id: 'a', kind: 'note', text: 'x' }] },
    };
    expect(parses(design(region(), frame))).toBe(true);
    expect(parses(design(region(), { regions: { stub: 'sideways' } }))).toBe(false);
    expect(parses(design(region(), { baseline: { details: [{ id: 'a', kind: 'video' }] } }))).toBe(
      false,
    );
  });
});
