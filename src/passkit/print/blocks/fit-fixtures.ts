/** Helpers for the fitter's tests: blocks, a design with one region slot changed, and a run that keeps the face fit. */

import type { PaperSize } from '../../template/paper-sizes.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import type { Scene, SceneItem, SceneText } from '../scene.ts';
import { type PrintDesign, type PrintDesignInput, PrintDesignSchema } from '../schema.ts';
import { Block } from './schema.ts';

export const B = (o: object): Block => Block.parse(o);
export const lines = (n: number): string[] => Array.from({ length: n }, (_, i) => `Row ${i} value`);
export const list = (id: string, n: number, more: object = {}): Block =>
  B({ id, kind: 'list', lines: lines(n), ...more });
export const note = (id: string, text = 'alpha beta gamma delta '.repeat(9), more: object = {}) =>
  B({ id, kind: 'note', text, ...more });
export const terms = (id: string): Block =>
  B({ id, kind: 'terms', text: 'Long terms text. '.repeat(14) });

type Face = { slots: Record<string, unknown>[] };
type Formats = Record<string, { front?: Face; back?: Face }>;

/** The regions fixture with one region slot of the page or half format patched. */
export function withRegion(
  format: 'page' | 'half',
  slot: string,
  patch: Record<string, unknown>,
): PrintDesign {
  const d = structuredClone(REGIONS) as unknown as { formats: Formats };
  const s = d.formats[format]?.front?.slots.find((q) => q.id === slot);
  if (!s) throw new Error(`no slot ${slot}`);
  Object.assign(s, patch);
  return PrintDesignSchema.parse(d as unknown as PrintDesignInput);
}

export const texts = (items: readonly SceneItem[]): SceneText[] =>
  items.flatMap((i) =>
    i.type === 'text' ? [i] : i.type === 'group' || i.type === 'clip' ? texts(i.items) : [],
  );
export const textOf = (t: SceneText): string => t.runs.map((r) => r.text).join('');
/** The first line drawn with this text in the scene. */
export const find = (scene: Scene, word: string): SceneText | undefined =>
  scene.pages.flatMap((p) => texts(p.items)).find((t) => textOf(t).includes(word));

/** Every region of the fixture emptied, so only the lists a test gives are drawn. */
export const EMPTY = { lead: [], details: [], info: [], foot: [], cutout: [] };

export function run(
  size: PaperSize,
  blocks: Record<string, Block[]>,
  design: PrintDesign = REGIONS,
) {
  const scene = layoutScene(inputFor(design, size, { blocks }));
  const events = (scene.fit ?? []).map(
    (e) =>
      `${e.slot}:${e.block}:${e.event}${e.rows === undefined ? '' : `=${e.rows}`}${e.to ? `>${e.to}` : ''}`,
  );
  return { scene, events };
}

/** mulberry32: a seeded generator, so the same seed is the same blocks everywhere. */
export function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS_DRAWN = ['lead', 'details', 'info', 'foot', 'cutout'] as const;

/**
 * Raw blocks, as an API client would send them. `flip` writes each object's keys the other way
 * round. `wild` adds columns and chips, and marks many more blocks `keep`, in any region.
 */
export function raw(seed: number, flip: boolean, wild = false): Record<string, Block[]> {
  const next = rng(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const kinds = ['heading', 'note', 'list', 'terms', 'spacer', 'divider', 'columns', 'chips'];
  const keepable = wild
    ? kinds.filter((k) => k !== 'spacer' && k !== 'divider')
    : kinds.slice(0, 3);
  let keeps = 0;
  const out: Record<string, Block[]> = {};
  for (const region of REGIONS_DRAWN) {
    const blocks: Block[] = [];
    for (let i = 0; i < 1 + pick(8); i++) {
      const id = `${region}-${i}`;
      const kind = kinds[pick(wild ? 8 : 6)] as string;
      const o: Record<string, unknown> = { id, kind };
      if (kind === 'heading') o.text = `Head ${'w'.repeat(1 + pick(12))}`;
      if (kind === 'note') o.text = 'alpha beta gamma '.repeat(1 + pick(10));
      if (kind === 'list')
        o.lines = Array.from({ length: 1 + pick(12) }, (_, k) => `Row ${k} ${id}`);
      if (kind === 'terms') o.text = 'Terms apply. '.repeat(1 + pick(14));
      if (kind === 'columns')
        o.pairs = Array.from({ length: 2 + pick(7) }, (_, k) => ({
          label: `Label ${k}`,
          text: 'value '.repeat(1 + pick(8)),
        }));
      if (kind === 'chips')
        o.items = Array.from({ length: 1 + pick(6) }, (_, k) => `Chip ${k} ${'c'.repeat(pick(8))}`);
      if (
        keepable.includes(kind) &&
        (wild || (region !== 'lead' && region !== 'cutout')) &&
        keeps < 3 &&
        next() < (wild ? 0.5 : 0.2)
      ) {
        o.keep = true;
        keeps++;
      }
      const e = Object.entries(o);
      blocks.push(B(Object.fromEntries(flip ? e.reverse() : e)));
    }
    out[region] = blocks;
  }
  if (!flip) return out;
  return Object.fromEntries(Object.entries(out).reverse());
}

/** The regions fixture with the boxes of some slots of one face replaced. */
export function withBoxes(
  format: 'card-portrait' | 'page' | 'half',
  face: 'front' | 'back',
  boxes: Record<string, object[]>,
): PrintDesign {
  const d = structuredClone(REGIONS) as unknown as {
    formats: Record<string, Partial<Record<'front' | 'back', Face>>>;
  };
  for (const s of d.formats[format]?.[face]?.slots ?? [])
    if (s.id && boxes[s.id as string]) s.boxes = boxes[s.id as string];
  return PrintDesignSchema.parse(d as unknown as PrintDesignInput);
}
