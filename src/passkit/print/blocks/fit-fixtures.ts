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
