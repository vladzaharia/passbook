import { describe, expect, it } from 'vitest';
import { SIGNATURE } from '../print/layout-fixtures.ts';
import { resolvePaper } from './paper.ts';
import { effectiveBindings } from './paper-content-bind.ts';
import { designSlots } from './paper-design-slots.ts';

const paper = (extra: Record<string, unknown> = {}) =>
  resolvePaper({ schema: 1, size: 'cr80', barcode: 'qr', ...extra });

describe('designSlots', () => {
  it('lists the design slots, parts expanded, with their bindings', () => {
    const slots = designSlots(paper({ design: SIGNATURE.id }), 'admission', [SIGNATURE]);
    expect(slots.find((s) => s.id === 'title')?.bind).toEqual({ role: 'title' });
  });

  it('falls back to the default design for the kind and size', () => {
    expect(designSlots(paper(), 'admission', [SIGNATURE]).map((s) => s.id)).toContain('title');
  });

  it('is empty when no design fits, so an org edit binds nothing', () => {
    expect(designSlots(paper(), 'admission', [])).toEqual([]);
  });

  it('lets an org edit bind to a listed slot only', () => {
    const slots = designSlots(paper({ design: SIGNATURE.id }), 'admission', [SIGNATURE]);
    const edits = new Map([
      ['title', { text: 'Mine' }],
      ['nope', { text: 'Other' }],
    ]);
    const bound = effectiveBindings(slots, edits);
    expect(bound.get('title')).toEqual({ text: 'Mine' });
    expect(bound.has('nope')).toBe(false);
  });
});
