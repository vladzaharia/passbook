import { describe, expect, it } from 'vitest';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import {
  addReason,
  admits,
  facesOf,
  NEW_BLOCK,
  regionsOn,
  stockFor,
  storedIds,
  summaryOf,
} from './print-outline-model.ts';

describe('print outline model', () => {
  it('lists faces front first and regions in order', () => {
    const map = { info: 'back', lead: 'front', details: 'back' } as const;
    expect(facesOf(map)).toEqual(['front', 'back']);
    expect(regionsOn(map, 'back')).toEqual(['details', 'info']);
  });

  it('reads stock from the size and face', () => {
    expect(stockFor('cr80', 'front')).toBe('card-front');
    expect(stockFor('cr80', 'solo')).toBe('card-solo');
    expect(stockFor('letter', 'front')).toBe('page');
  });

  it('narrows the admit table by the slot allow list, and bars a code on a solo card', () => {
    expect(admits('details', 'card-solo', undefined)).not.toContain('code');
    expect(admits('details', 'page', ['note', 'code'])).toEqual(['note', 'code']);
    expect(admits('cutout', 'page', undefined)).not.toContain('list');
  });

  it('says why a kind cannot be added', () => {
    const base = {
      region: 'details',
      stock: 'page',
      regionBlocks: 0,
      printBlocks: 0,
      face: [],
    } as const;
    expect(addReason('note', base)).toBeUndefined();
    expect(addReason('note', { ...base, regionBlocks: 8 })).toBe('Region full');
    expect(
      addReason('note', { ...base, region: 'lead', stock: 'card-front', regionBlocks: 3 }),
    ).toBe('3 blocks on a card front');
    expect(addReason('note', { ...base, printBlocks: 24 })).toBe('24 blocks used');
    const code = { id: 'c', kind: 'code', link: 'org-site' } as Block;
    expect(addReason('code', { ...base, face: [code] })).toBe('One code per face');
  });

  it('starts every kind with a body and summarises blocks', () => {
    expect(Object.keys(NEW_BLOCK)).toHaveLength(12);
    expect(summaryOf({ id: 'a', kind: 'field', label: 'Seat', text: '12' } as Block)).toBe(
      'Seat: 12',
    );
    expect(storedIds({ blocks: { regions: { details: { blocks: [{ id: 'a' }] } } } })).toEqual(
      new Set(['a']),
    );
  });
});
