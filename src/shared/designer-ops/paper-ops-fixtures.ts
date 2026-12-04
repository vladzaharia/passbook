import { expect } from 'vitest';
import type { RegionList } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError, type RegionFaces } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

export const baselines = {
  info: [
    { id: 'venue', kind: 'heading', text: '{{event.venue}}' },
    { id: 'terms', kind: 'note', text: 'No refunds.', keep: true },
  ],
  foot: [{ id: 'contact', kind: 'note', text: 'Ask.' }],
  lead: [{ id: 'when', kind: 'note', text: 'Tonight.' }],
} as const;

/** Paper draws every region on one face; a card draws `lead` on the front, the rest on the back. */
export const paperFaces: RegionFaces = { info: 'front', foot: 'front', lead: 'front' };
export const cardFaces: RegionFaces = { info: 'back', foot: 'back', lead: 'front' };

export const withPaper = (extra: Record<string, unknown> = {}): DesignDoc => {
  const d: DesignDoc = {
    passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
    manifest: structuredClone(EVENT_MANIFEST) as unknown as DesignDoc['manifest'],
    assets: [],
  };
  d.manifest.paper = { schema: 1, size: 'letter', barcode: 'qr', ink: 'mono', ...extra };
  return d;
};
export const lists = (d: DesignDoc) =>
  ((d.manifest.paper as { blocks?: { regions: Record<string, RegionList> } }).blocks?.regions ??
    {}) as Record<string, RegionList>;
export const ids = (d: DesignDoc, r: string) => lists(d)[r]?.blocks.map((b) => b.id);
export const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof BlockOpError ? e.code : String(e);
  }
  return null;
};
export const remove = (id: string): Op => ({ op: 'paper-block-remove', id });

/** The invariant after every op: unique ids over stored blocks and unstored baselines; tombstones name absent blocks. */
export function expectSound(
  d: DesignDoc,
  bases: Record<string, readonly { id: string }[]> = baselines,
): void {
  const stored = lists(d);
  const seen: string[] = [];
  for (const r of new Set([...Object.keys(stored), ...Object.keys(bases)])) {
    const list = stored[r];
    const own = list ? list.blocks : (bases[r] ?? []);
    for (const b of own) seen.push(b.id);
    for (const t of list?.removed ?? [])
      expect(list?.blocks.some((b) => b.id === t || b.from === t)).toBe(false);
    for (const b of list?.blocks ?? [])
      if (b.from) expect(bases[r]?.some((x) => x.id === b.from)).toBe(true);
  }
  expect(seen.filter((id, i) => seen.indexOf(id) !== i)).toEqual([]);
}

/** Applies the ops in order, checking the invariant after each. */
export const runWith =
  (faces: RegionFaces) =>
  (d: DesignDoc, ...ops: Op[]) =>
    ops.reduce((a, o) => {
      const next = applyOpWith(a, o, { baselines: baselines as never, faces });
      expectSound(next);
      return next;
    }, d);
export const run = runWith(paperFaces);
