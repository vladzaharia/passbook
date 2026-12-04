/** The design picker's queries over the generated registry (01 2.4). */
import {
  PRINT_DESIGN_INDEX,
  PRINT_DESIGN_LOADERS,
  PRINT_DESIGNS,
  PRINT_MOTIFS,
  PRINT_PARTS,
} from '../../generated/print-designs.ts';
import type { PaperKind } from '../template/paper-schema.ts';
import type { PaperSize } from '../template/paper-sizes.ts';
import type { DesignContext } from './check.ts';
import { hasFrame } from './frames.ts';
import type { PrintNeed } from './roles.ts';
import type { PrintDesign, PrintMotif } from './schema.ts';
import { formatOf } from './schema-base.ts';

export interface DesignQuery {
  kind: PaperKind;
  size: PaperSize;
  blueprint?: string;
  /** What the template provides; a design whose `needs` are not all here is left out. */
  has?: readonly PrintNeed[];
}

const byRank = (a: PrintDesign, b: PrintDesign) =>
  a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isSignature = (d: PrintDesign) => d.offers !== undefined;

/**
 * The designs the picker shows, in order: the blueprint's signature, the alternates it `offers`,
 * sibling signatures, then the rest by `rank` and id.
 */
export function designsFor(
  q: DesignQuery,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign[] {
  const has = new Set(q.has ?? []);
  const fits = designs.filter(
    (d) =>
      hasFrame(d, q.size) &&
      d.fits.kinds.includes(q.kind) &&
      d.fits.needs.every((n) => has.has(n)) &&
      (!d.fits.only || (q.blueprint !== undefined && d.fits.blueprints.includes(q.blueprint))),
  );
  const out: PrintDesign[] = [];
  const take = (d: PrintDesign | undefined) => {
    if (d && !out.includes(d)) out.push(d);
  };
  const own = q.blueprint
    ? fits
        .filter((d) => isSignature(d) && d.fits.blueprints.includes(q.blueprint as string))
        .sort(byRank)
    : [];
  for (const sig of own) {
    take(sig);
    for (const id of sig.offers ?? []) take(fits.find((d) => d.id === id));
  }
  for (const d of fits.filter(isSignature).sort(byRank)) take(d);
  for (const d of [...fits].sort(byRank)) take(d);
  return out;
}

/** The design a template without a `design` key prints with. */
export function defaultDesign(
  kind: PaperKind,
  size: PaperSize,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign | undefined {
  const format = formatOf(size);
  return designs.find(
    (d) => hasFrame(d, size) && d.defaultFor.some((f) => f.kind === kind && f.format === format),
  );
}

/** The registry's motif names and parts by id or alias, for `checkDesign` and the renderers. */
export function printContext(): DesignContext {
  return {
    motifs: new Set(PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases])),
    motifData: new Map(
      PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m as PrintMotif] as const)),
    ),
    parts: new Map(PRINT_PARTS.flatMap((p) => [p.id, ...p.aliases].map((n) => [n, p] as const))),
  };
}

/** The canonical id for an id or a retired alias. */
export function resolveId(
  id: string,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): string | undefined {
  return (designs.find((d) => d.id === id) ?? designs.find((d) => d.aliases.includes(id)))?.id;
}

const loaded = new Map<string, Promise<PrintDesign>>();

/** A design's body by id or retired alias, from its own module. Rejects on an unknown id. */
export function loadDesign(id: string): Promise<PrintDesign> {
  const canonical = PRINT_DESIGN_INDEX.find((e) => e.id === id || e.aliases.includes(id))?.id;
  const load = canonical === undefined ? undefined : PRINT_DESIGN_LOADERS[canonical];
  if (canonical === undefined || !load)
    return Promise.reject(new Error(`unknown print design ${id}`));
  let p = loaded.get(canonical);
  if (!p) {
    p = load().then((m) => m.design);
    loaded.set(canonical, p);
  }
  return p;
}

/** Designs loaded up front, for code that cannot await: a design that was not loaded throws. */
export class DesignSet {
  private readonly byId = new Map<string, PrintDesign>();
  constructor(designs: readonly PrintDesign[]) {
    for (const d of designs) {
      this.byId.set(d.id, d);
      for (const a of d.aliases) this.byId.set(a, d);
    }
  }
  get(id: string): PrintDesign {
    const d = this.byId.get(id);
    if (!d) throw new Error(`print design ${id} was not loaded`);
    return d;
  }
  list(): PrintDesign[] {
    return [...new Set(this.byId.values())];
  }
}

export async function loadDesigns(ids: readonly string[]): Promise<DesignSet> {
  return new DesignSet(await Promise.all([...new Set(ids)].map(loadDesign)));
}
