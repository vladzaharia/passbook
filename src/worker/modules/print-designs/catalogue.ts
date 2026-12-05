import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { type BindScope, baselinesForTemplate } from '../../../passkit/print/blocks/bind.ts';
import type { RegionStock } from '../../../passkit/print/blocks/regions.ts';
import { allowedKinds, blockCap, regionStock } from '../../../passkit/print/blocks/regions.ts';
import type { BlockRegion } from '../../../passkit/print/blocks/schema.ts';
import { frameFor, hasFrame, layoutPage, placeSlots } from '../../../passkit/print/frames.ts';
import { declarationsOf, drawnRegions, resolveRegion } from '../../../passkit/print/region-decl.ts';
import { designsFor, printContext, resolveId } from '../../../passkit/print/registry.ts';
import type { Face, Frame, PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf } from '../../../passkit/print/schema-base.ts';
import { DECOR_SLOTS, LOCKED_SLOTS } from '../../../passkit/print/slot-rules.ts';
import { slotsOf } from '../../../passkit/template/paper-design-issues.ts';
import { PAPER_SIZES, type PaperSize, stockOf } from '../../../passkit/template/paper-sizes.ts';
import type {
  PrintDesignDetail,
  PrintDesignListQuery,
  PrintDesignSummary,
} from '../../../shared/contracts/print-designs.ts';
import { printSlotLabel } from '../../../shared/copy/print-slots.ts';
import { currentBlueprintId } from '../../../shared/retired-blueprints.ts';
import { NotFoundError } from '../../platform/errors.ts';

/** The list query once `templateId` is resolved: a class and a size, always. */
export type ResolvedListQuery = Omit<PrintDesignListQuery, 'kind' | 'size' | 'templateId'> &
  Required<Pick<PrintDesignListQuery, 'kind' | 'size'>>;

export const FACES = ['front', 'back', 'solo'] as const;

export function summaryOf(d: PrintDesign): PrintDesignSummary {
  return {
    id: d.id,
    aliases: d.aliases,
    name: d.name,
    signature: d.offers !== undefined,
    kinds: d.fits.kinds,
    blueprints: d.fits.blueprints,
    only: d.fits.only,
    needs: d.fits.needs,
    sizes: PAPER_SIZES.filter((s) => hasFrame(d, s)),
    offers: d.offers ?? [],
    options: (d.options ?? []).map((o) => ({ id: o.id, values: o.values, default: o.default })),
    mono: d.mono ?? null,
    rank: d.rank,
  };
}

/** The designs a template can pick, in picker order. */
export function listDesigns(
  q: ResolvedListQuery,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): { designs: PrintDesignSummary[]; total: number } {
  const found = designsFor(
    {
      kind: q.kind,
      size: q.size,
      blueprint: q.blueprint === undefined ? undefined : currentBlueprintId(q.blueprint),
      has: q.has ?? [],
    },
    designs,
  );
  return { designs: found.map(summaryOf), total: found.length };
}

/** A design by id or retired alias; unknown is a 404. */
export function findDesign(
  id: string,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign {
  const canonical = resolveId(id, designs);
  const found = canonical ? designs.find((d) => d.id === canonical) : undefined;
  if (!found) throw new NotFoundError('Print design not found.', 'PRINT_DESIGN_NOT_FOUND');
  return found;
}

/** The faces a template prints at a size (as the layout picks them): a card's front and back, or its solo face. */
function printedFaces(d: PrintDesign, size: PaperSize, faces?: 'both' | 'front'): readonly Face[] {
  if (stockOf(size) !== 'card') return ['front'];
  if (faces === 'front') return [frameFor(d, size, 'solo') ? 'solo' : 'front'];
  return ['front', 'back'];
}

/** What a region takes on a face: its slot's `allow` (the target's, for an alias) else the stock's kinds, and its cap. */
function ruleOf(
  placed: Parameters<typeof declarationsOf>[0],
  frame: Frame,
  region: BlockRegion,
  stock: RegionStock,
): NonNullable<PrintDesignDetail['regionRules'][BlockRegion]> {
  const { byRegion } = declarationsOf(placed, frame);
  const r = resolveRegion(byRegion, region);
  const d = r.ok ? byRegion.get(r.region) : undefined;
  const slot = d?.kind === 'box' && d.placed.slot.type === 'region' ? d.placed.slot : undefined;
  const own = byRegion.get(region);
  const ownSlot =
    own?.kind === 'box' && own.placed.slot.type === 'region' ? own.placed.slot : undefined;
  return {
    allow: [...(slot?.allow ?? allowedKinds(region, stock))],
    cap: ownSlot ? (ownSlot.blocks ?? blockCap(region, stock)) : blockCap(region, stock),
  };
}

/** One design; with `size` also the slots each face draws there, the ids `paper-slot` edits. */
export function getDesign(
  id: string,
  size?: (typeof PAPER_SIZES)[number],
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
  /** A template in context: baseline blocks it cannot bind are left out. */
  bind?: BindScope,
  /** The template's `paper.faces`: `front` prints a card's single solo face. */
  faces?: 'both' | 'front',
): PrintDesignDetail {
  const d = findDesign(id, designs);
  const { parts } = printContext();
  const slots: PrintDesignDetail['slots'] = [];
  const baseline: PrintDesignDetail['baseline'] = {};
  const regionFaces: PrintDesignDetail['regionFaces'] = {};
  const regionRules: PrintDesignDetail['regionRules'] = {};
  if (size) {
    const printed = printedFaces(d, size, faces);
    for (const face of FACES) {
      const frame = frameFor(d, size, face);
      if (!frame) continue;
      const { placed } = placeSlots(frame, layoutPage(size), parts);
      for (const region of drawnRegions(placed, frame)) {
        baseline[region] = [...(frame.baseline?.[region] ?? baseline[region] ?? [])];
        if (printed.includes(face)) {
          regionFaces[region] = face;
          regionRules[region] = ruleOf(placed, frame, region, regionStock(formatOf(size), face));
        }
      }
      // Decor draws the look and has no controls: it is not listed. Order reads top to bottom, then left to right.
      const content = placed
        .filter(({ slot }) => !DECOR_SLOTS.has(slot.type))
        .sort(
          (a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.z - b.z || a.order - b.order,
        );
      content.forEach(({ slot }, order) => {
        const locked = LOCKED_SLOTS.has(slot.type);
        slots.push({
          id: slot.id,
          type: slot.type,
          face,
          bind: 'bind' in slot && slot.bind ? { ...slot.bind } : null,
          label: printSlotLabel(slot.id, slot.type),
          order,
          locked,
          hideable: !locked,
          editable: !locked,
        });
      });
    }
  }
  return {
    ...summaryOf(d),
    defaultFor: d.defaultFor,
    slots,
    offered: [...slotsOf(d)].map(([id, type]) => ({ id, type })),
    baseline: bind ? baselinesForTemplate(baseline, bind) : baseline,
    regionFaces,
    regionRules,
  };
}
