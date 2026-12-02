import { checkDesign } from './check.ts';
import signature from './fixtures/designs/fixture-signature/design.json' with { type: 'json' };
import { PARTS } from './layout-fixtures.ts';
import { type PrintDesignInput, PrintDesignSchema } from './schema.ts';

export interface FrameJson {
  slots: Record<string, unknown>[];
  regions?: Record<string, string>;
  baseline?: Record<string, unknown[]>;
  sizes?: Record<string, unknown>;
}
export type Edit = (
  f: (format: string, face: string) => FrameJson,
  formats: Record<string, unknown>,
) => void;

/** The fixture with one change; `codes` are the region checks it raises, in report order. */
export function run(edit: Edit, late = false) {
  const d = structuredClone(signature) as unknown as { formats: Record<string, unknown> };
  const find = (format: string, face: string) =>
    (d.formats[format] as Record<string, FrameJson>)[face] as FrameJson;
  if (!late) edit(find, d.formats);
  const design = PrintDesignSchema.parse(d as unknown as PrintDesignInput);
  // `late` edits what the schema would refuse: the kinds R1b adds are not in the union yet
  if (late)
    edit(
      (format, face) =>
        (design.formats[format as 'half'] as unknown as Record<string, FrameJson>)[
          face
        ] as FrameJson,
      design.formats,
    );
  return checkDesign(design, { motifs: new Set(['rosette']), parts: PARTS }).filter(
    (i) => i.code.startsWith('PRINT_REGION_') || i.code === 'PRINT_FIXED_TEXT',
  );
}
export const codes = (edit: Edit, late = false) => run(edit, late).map((i) => i.code);
export const region = (id: string, name: string, box: object, more: object = {}) => ({
  id,
  type: 'region',
  region: name,
  boxes: [box],
  base: 8,
  max: 10,
  ...more,
});
export const slotOf = (f: FrameJson, id: string) =>
  f.slots.find((s) => s.id === id) as Record<string, unknown>;
export const note = (id: string) => ({ id, kind: 'note', text: 'x' });
