import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { type BindScope, baselinesForTemplate } from '../../../passkit/print/blocks/bind.ts';
import { frameFor, hasFrame, pageRect, placeSlots } from '../../../passkit/print/frames.ts';
import { drawnRegions } from '../../../passkit/print/region-decl.ts';
import { designsFor, printContext, resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { PAPER_SIZES } from '../../../passkit/template/paper-sizes.ts';
import type {
  PrintDesignDetail,
  PrintDesignListQuery,
  PrintDesignSummary,
} from '../../../shared/contracts/print-designs.ts';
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
    { kind: q.kind, size: q.size, blueprint: q.blueprint, has: q.has ?? [] },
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

/** One design; with `size` also the slots each face draws there, the ids `paper-slot` edits. */
export function getDesign(
  id: string,
  size?: (typeof PAPER_SIZES)[number],
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
  /** A template in context: baseline blocks it cannot bind are left out. */
  bind?: BindScope,
): PrintDesignDetail {
  const d = findDesign(id, designs);
  const { parts } = printContext();
  const slots: PrintDesignDetail['slots'] = [];
  const baseline: PrintDesignDetail['baseline'] = {};
  if (size)
    for (const face of FACES) {
      const frame = frameFor(d, size, face);
      if (!frame) continue;
      const { placed } = placeSlots(frame, pageRect(size), parts);
      for (const region of drawnRegions(placed, frame))
        baseline[region] = [...(frame.baseline?.[region] ?? baseline[region] ?? [])];
      for (const { slot } of placed) {
        slots.push({
          id: slot.id,
          type: slot.type,
          face,
          bind: 'bind' in slot && slot.bind ? { ...slot.bind } : null,
          editable: slot.type !== 'code' && slot.type !== 'typed',
        });
      }
    }
  return {
    ...summaryOf(d),
    defaultFor: d.defaultFor,
    slots,
    baseline: bind ? baselinesForTemplate(baseline, bind) : baseline,
  };
}
