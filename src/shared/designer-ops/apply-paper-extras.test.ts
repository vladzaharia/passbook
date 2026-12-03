import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOp, applyOpWith } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { ASSISTANT_OP_NAMES, OpSchema } from '@/shared/designer-ops/index.ts';

const doc = (): DesignDoc => ({
  passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
  manifest: structuredClone(EVENT_MANIFEST) as unknown as DesignDoc['manifest'],
  assets: [],
});

describe('paper op, print design keys', () => {
  it('writes the keys, keeps them through later patches and drops one on null', () => {
    let d = applyOp(doc(), {
      op: 'paper',
      patch: {
        size: 'cr80',
        design: 'ledger',
        faces: 'front',
        punch: true,
        palette: { bg: '#112233', fg: '#ffffff', accent: '#ff0000' },
        logo: 'hide',
        add: true,
        art: { front: 'print-front', focus: [0.5, 0.25] },
        options: { corner: 'round' },
      },
    });
    expect(d.manifest.paper).toMatchObject({
      schema: 1,
      size: 'cr80',
      design: 'ledger',
      faces: 'front',
      punch: true,
      logo: 'hide',
      add: true,
      art: { front: 'print-front', focus: [0.5, 0.25] },
      custom: { options: { corner: 'round' } },
    });
    d = applyOp(d, { op: 'paper', patch: { barcode: 'code128', design: null, punch: null } });
    const block = d.manifest.paper as Record<string, unknown>;
    expect(block.barcode).toBe('code128');
    expect(block.faces).toBe('front');
    expect(block).not.toHaveProperty('design');
    expect(block).not.toHaveProperty('punch');
    d = applyOp(d, { op: 'paper', patch: { options: null } });
    expect(d.manifest.paper).not.toHaveProperty('custom');
  });

  it('keeps slot edits and options on a design change for the prune to judge, and drops what the offer lacks', () => {
    let d = applyOp(doc(), {
      op: 'paper',
      patch: { design: 'ledger', options: { corner: 'round' } },
    });
    d = applyOp(d, { op: 'paper-slot', slot: 'venue', edit: { hide: true } });
    const same = applyOp(d, { op: 'paper', patch: { design: 'ledger', barcode: 'code128' } });
    expect(same.manifest.paper).toMatchObject({
      custom: { slots: { venue: { hide: true } }, options: { corner: 'round' } },
    });
    const next = applyOp(d, { op: 'paper', patch: { design: 'other' } });
    expect(next.manifest.paper).toMatchObject({ design: 'other' });
    expect(next.manifest.paper).toMatchObject({
      custom: { slots: { venue: { hide: true } }, options: { corner: 'round' } },
    });
    const none = applyOpWith(
      d,
      { op: 'paper', patch: { design: 'other' } },
      { switchTo: {}, offer: { slots: [], options: [] } },
    );
    expect(none.manifest.paper).not.toHaveProperty('custom');
    const some = applyOpWith(
      d,
      { op: 'paper', patch: { design: 'other', options: { a: 'b' } } },
      { switchTo: {}, offer: { slots: [], options: [{ id: 'a', values: ['b'] }] } },
    );
    expect(some.manifest.paper).toMatchObject({ custom: { options: { a: 'b' } } });
    expect((some.manifest.paper as { custom: object }).custom).not.toHaveProperty('slots');
  });

  it('rejects a reserved option key and a bad design id', () => {
    const bad = (patch: unknown) => OpSchema.safeParse({ op: 'paper', patch }).success;
    expect(bad({ design: 'Not Kebab' })).toBe(false);
    expect(bad({ options: { constructor: 'x' } })).toBe(false);
    expect(bad({ design: 'ledger', options: { corner: 'round' } })).toBe(true);
  });
});

describe('paper-slot op', () => {
  it('edits a slot, keeps the others and removes on null', () => {
    let d = applyOp(doc(), { op: 'paper-slot', slot: 'venue', edit: { role: 'title' } });
    d = applyOp(d, { op: 'paper-slot', slot: 'note', edit: { text: 'Bring ID', label: 'Note' } });
    expect(d.manifest.paper).toMatchObject({
      schema: 1,
      custom: { slots: { venue: { role: 'title' }, note: { text: 'Bring ID', label: 'Note' } } },
    });
    d = applyOp(d, { op: 'paper-slot', slot: 'venue', edit: { hide: true } });
    expect((d.manifest.paper as { custom: { slots: unknown } }).custom.slots).toMatchObject({
      venue: { hide: true },
    });
    d = applyOp(d, { op: 'paper-slot', slot: 'venue', edit: null });
    d = applyOp(d, { op: 'paper-slot', slot: 'note', edit: null });
    expect(d.manifest.paper).not.toHaveProperty('custom');
  });

  it('refuses two bindings and a reserved slot id', () => {
    const ok = (op: unknown) => OpSchema.safeParse(op).success;
    expect(ok({ op: 'paper-slot', slot: 'a', edit: { role: 'title', text: 'x' } })).toBe(false);
    expect(ok({ op: 'paper-slot', slot: '__proto__', edit: { hide: true } })).toBe(false);
    expect(ok({ op: 'paper-slot', slot: 'prototype', edit: null })).toBe(false);
    expect(ok({ op: 'paper-slot', slot: 'a', edit: { hide: true }, extra: 1 })).toBe(false);
  });
});

describe('paper-back op', () => {
  it('sets the blocks, and an empty list drops them', () => {
    const blocks = [{ title: 'Terms', text: 'No refunds.' }, { fields: ['level'] }];
    let d = applyOp(doc(), { op: 'paper-back', blocks });
    expect(d.manifest.paper).toMatchObject({ schema: 1, back: blocks });
    d = applyOp(d, { op: 'paper-back', blocks: [] });
    expect(d.manifest.paper).not.toHaveProperty('back');
  });

  it('allows six blocks at most and none with both text and fields', () => {
    const ok = (blocks: unknown) => OpSchema.safeParse({ op: 'paper-back', blocks }).success;
    expect(ok(Array.from({ length: 6 }, () => ({ text: 'x' })))).toBe(true);
    expect(ok(Array.from({ length: 7 }, () => ({ text: 'x' })))).toBe(false);
    expect(ok([{ text: 'x', fields: ['a'] }])).toBe(false);
  });
});

describe('assistant', () => {
  it('does not offer the print design ops', () => {
    const names: string[] = [...ASSISTANT_OP_NAMES];
    for (const n of ['paper', 'paper-slot', 'paper-back']) expect(names).not.toContain(n);
  });
});
