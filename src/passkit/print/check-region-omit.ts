/** `omit` (6E5): a strip says a region is not drawn at its size; the region, its baseline and its stored list stay the same everywhere. */
import { MIN_REGION_GAP_MM, REGION_FLOOR_MM } from './blocks/regions.ts';
import type { BlockRegion } from './blocks/schema.ts';
import {
  at,
  DOT_MM,
  doorDots,
  type PlacedFace,
  type PrintIssue,
  QR_MODULES,
  QR_QUIET,
  SAFE_MARGIN_MM,
} from './check-types.ts';
import { declarationsOf, omittedRegions } from './region-decl.ts';

/** What a ticket must always carry: the terms, the org's brand and the code. */
const REQUIRED_KINDS: ReadonlySet<string> = new Set(['terms', 'logo', 'code']);

/** `details` takes the overflow and the aliases of the others, so it is always drawn; `cutout` is not a strip region. */
const OMITTABLE: ReadonlySet<BlockRegion> = new Set(['lead', 'stub', 'info', 'foot']);

/**
 * A strip may omit a region only when its printable height cannot hold the smallest door tile
 * (floor dots, quiet zone included), one smallest region box and the gap between them. Of the
 * sizes today that is the 50.8 mm `stub` alone.
 */
export const OMIT_BELOW_MM =
  (QR_MODULES + 2 * QR_QUIET) * doorDots('strip', false) * DOT_MM +
  REGION_FLOOR_MM.paper.h +
  MIN_REGION_GAP_MM;

/** Each `omitTo` entry names an omitted region and a fallback that has boxes of its own and is not itself omitted, with no cycle. */
function checkOmitTo(
  face: PlacedFace,
  omitted: readonly BlockRegion[],
  add: (r: BlockRegion, detail: string) => void,
): void {
  const omitTo = face.ref.frame.omitTo ?? {};
  const { byRegion } = declarationsOf(face.placed, face.ref.frame);
  for (const [r, to] of Object.entries(omitTo) as [BlockRegion, BlockRegion][]) {
    if (!omitted.includes(r)) add(r, `omitTo names ${r}, which this frame does not omit`);
    else if (omitTo[to] !== undefined && cycles(omitTo, r))
      add(r, `omitTo of ${r} runs in a cycle through ${to}`);
    else if (omitted.includes(to)) add(r, `fallback ${to} of ${r} is itself omitted`);
    else if (byRegion.get(to)?.kind !== 'box')
      add(r, `fallback ${to} of ${r} has no boxes of its own here`);
  }
}

const cycles = (omitTo: Partial<Record<BlockRegion, BlockRegion>>, from: BlockRegion): boolean => {
  const seen = new Set<BlockRegion>();
  for (let at: BlockRegion | undefined = from; at; at = omitTo[at]) {
    if (seen.has(at)) return true;
    seen.add(at);
  }
  return false;
};

export function checkOmit(face: PlacedFace, issues: PrintIssue[]): void {
  const omitted = omittedRegions(face.ref.frame);
  const add = (r: BlockRegion, detail: string) =>
    issues.push({ code: 'PRINT_REGION_OMIT', at: at(face, r), detail });
  checkOmitTo(face, omitted, add);
  if (omitted.length === 0) return;
  const printable = face.page.h - 2 * SAFE_MARGIN_MM.strip;
  for (const r of omitted) {
    if (face.stock !== 'strip') add(r, 'only a strip may omit a region');
    else if (!OMITTABLE.has(r)) add(r, `${r} holds the body and is always drawn`);
    else if (printable >= OMIT_BELOW_MM)
      add(r, `${printable.toFixed(1)} mm printable, omit needs under ${OMIT_BELOW_MM.toFixed(1)}`);
    if (face.ref.frame.baseline?.[r]?.some((b) => b.keep))
      add(r, `a keep block in ${r}, which is not drawn at this size`);
    const need = face.ref.frame.baseline?.[r]?.find((b) => REQUIRED_KINDS.has(b.kind));
    if (need) add(r, `${r} holds ${need.kind}, which a ticket always carries`);
  }
}
