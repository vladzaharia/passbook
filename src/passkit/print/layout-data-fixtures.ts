/** Test helper for the data and mark slot types: one slot on a card face, laid out alone. */
import { expect } from 'vitest';
import type { PaperSize } from '../template/paper-sizes.ts';
import { layoutFaces, layoutScene } from './layout.ts';
import { CAP_URL, CODE, inputFor, LOOKUP, SCAN, SERIAL } from './layout-fixtures.ts';
import type { LayoutContent } from './layout-types.ts';
import type { SceneItem } from './scene.ts';
import { type PrintDesign, PrintDesignSchema } from './schema.ts';

/** Every credential the guard knows, as the strings a hostile bind could carry. */
export const SECRETS = [CODE, LOOKUP, SCAN, SERIAL, CAP_URL] as const;

const face = (slots: object[]) => ({ slots });
/** A design with the given slots on the front of a card and on a half sheet. */
export function designOf(slots: object[]): PrintDesign {
  return PrintDesignSchema.parse({
    id: 'fixture-data',
    name: 'Data',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': { front: face(slots), back: face([]), solo: face(slots) },
      half: { front: face(slots) },
    },
  });
}

export interface Run {
  items: SceneItem[];
  blanked: string[];
  scene: ReturnType<typeof layoutScene>;
}

/** Lay `slot` out alone (id `s`), with `content` merged over the fixture's. */
export function run(
  slot: object,
  content: Partial<LayoutContent> = {},
  size: PaperSize = 'cr80',
  over: { ink?: 'colour' | 'mono' } = {},
): Run {
  const input = inputFor(designOf([{ id: 's', ...slot }]), size, { faces: 'front', ...over });
  const withContent = {
    ...input,
    content: { ...input.content, ...content, roles: { ...input.content.roles, ...content.roles } },
  };
  const laid = layoutFaces(withContent);
  const drawn = laid.faces[0]?.slots.find((s) => s.placed.slot.id === 's')?.drawn;
  return {
    items: drawn?.items ?? [],
    blanked: laid.blanked,
    scene: layoutScene(withContent),
  };
}

export const textsOf = (items: readonly SceneItem[]): string[] =>
  items.flatMap((i) => (i.type === 'text' ? [i.runs.map((r) => r.text).join('')] : []));

/** The scene, rounded, as the golden snapshots write it. */
const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
/** Short number arrays on one line, as biome writes them, so the snapshots pass the formatter. */
export const inline = (json: string) =>
  json.replace(
    /\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]/g,
    (_, n: string) => `[${n.replace(/,\s*/g, ', ')}]`,
  );
export const golden = (name: string, r: Pick<Run, 'scene'>) =>
  expect(`${inline(JSON.stringify(r.scene, round, 2))}\n`).toMatchFileSnapshot(
    `__golden__/${name}.json`,
  );
