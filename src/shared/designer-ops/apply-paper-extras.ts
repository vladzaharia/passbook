import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';

type Dict = Record<string, unknown>;

/** The additive print-design keys a `paper` patch may carry; `null` removes one. */
export const PATCH_KEYS = ['design', 'faces', 'punch', 'palette', 'art', 'logo', 'add'] as const;

const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The keys of the old block that a rebuild of the core keys must not lose, with the patch applied. */
export function carriedExtras(old: Dict, patch: Dict): Dict {
  const out: Dict = {};
  for (const key of ['back', 'blocks', ...PATCH_KEYS]) {
    const v = key in patch ? patch[key] : old[key];
    if (v !== null && v !== undefined) out[key] = v;
  }
  const custom = dictOf(old.custom);
  // The registry stays out of the web bundle, so a design change cannot tell what the new design
  // offers: it drops the slot edits and options the author set for the old one.
  const changed = 'design' in patch && (patch.design ?? undefined) !== (old.design ?? undefined);
  const options = 'options' in patch ? patch.options : changed ? undefined : custom.options;
  const next: Dict = {};
  if (custom.slots !== undefined && !changed) next.slots = custom.slots;
  if (options !== null && options !== undefined) next.options = options;
  if (Object.keys(next).length > 0) out.custom = next;
  return out;
}

function edit(doc: DesignDoc, change: (block: Dict) => void): DesignDoc {
  const next = copy(doc);
  const old = dictOf(next.manifest.paper);
  const block: Dict =
    Object.keys(old).length > 0 ? old : { schema: 1, size: 'letter', barcode: 'qr' };
  change(block);
  next.manifest.paper = block;
  return next;
}

/** One slot's edit in `custom.slots`; `null` removes it, and an empty `custom` goes with the last. */
export function setPaperSlot(doc: DesignDoc, slot: string, slotEdit: SlotEdit | null): DesignDoc {
  return edit(doc, (block) => {
    const custom = { ...dictOf(block.custom) };
    const slots = { ...dictOf(custom.slots) };
    if (slotEdit === null) delete slots[slot];
    else slots[slot] = slotEdit;
    if (Object.keys(slots).length > 0) custom.slots = slots;
    else delete custom.slots;
    if (Object.keys(custom).length > 0) block.custom = custom;
    else delete block.custom;
  });
}

/** The back blocks; an empty list drops the key. */
export function setPaperBack(doc: DesignDoc, blocks: BackBlock[]): DesignDoc {
  return edit(doc, (block) => {
    if (blocks.length > 0) block.back = blocks;
    else delete block.back;
  });
}
