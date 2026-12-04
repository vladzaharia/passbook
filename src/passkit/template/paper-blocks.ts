/**
 * The block lists a print draws (print designs 03 3.7, 3.9). A saved `paper.blocks` region replaces
 * the design's own list; `paper.back`, the older back-of-card blocks, becomes the `details` list
 * until a list is saved there.
 */

import { blockTexts } from '../print/blocks/kinds.ts';
import {
  type Block,
  type BlockLists,
  type BlockRegion,
  MAX_BLOCKS_PER_REGION,
} from '../print/blocks/schema.ts';
import { fieldKeysOf, textProblem } from '../print/blocks/scope.ts';
import type { BackBlock, PaperExtras } from './paper-extras.ts';

const ref = (key: string) => `{{fields.${key.split('.').at(-1) ?? key}}}`;

/** `paper.back` as notes. A text that paper cannot bind is left out; fields join into one text. */
export function upgradeBack(back: readonly BackBlock[]): Block[] {
  const out: Block[] = [];
  for (const [i, b] of back.entries()) {
    const text = 'text' in b ? b.text : b.fields.map(ref).join(', ');
    if (textProblem(text) !== null) continue;
    out.push({
      id: `back-${i + 1}`,
      kind: 'note',
      ...(b.title ? { title: b.title } : {}),
      text,
    });
  }
  return out.slice(0, MAX_BLOCKS_PER_REGION);
}

/** The saved lists; a region absent here draws the design's own. `paper.back` keeps its own slot. */
export function blockListsOf(extras: Pick<PaperExtras, 'blocks'>): BlockLists {
  const out: BlockLists = {};
  for (const [region, list] of Object.entries(extras.blocks?.regions ?? {}) as [
    BlockRegion,
    { blocks: Block[] } | undefined,
  ][])
    if (list) out[region] = list.blocks;
  return out;
}

/** Every `fields.<key>` the lists read: the content builder binds these from the template. */
export function fieldKeysIn(lists: Iterable<readonly Block[] | undefined>): string[] {
  const keys = new Set<string>();
  for (const list of lists)
    for (const b of list ?? [])
      for (const { text } of blockTexts(b)) for (const k of fieldKeysOf(text)) keys.add(k);
  return [...keys];
}

/** Every content role the lists read: a `list`'s role and the pass's `terms`. */
export function rolesIn(lists: Iterable<readonly Block[] | undefined>): string[] {
  const roles = new Set<string>();
  for (const list of lists)
    for (const b of list ?? []) {
      if (b.kind === 'list' && b.role) roles.add(b.role);
      if (b.kind === 'terms') roles.add('terms');
    }
  return [...roles];
}
