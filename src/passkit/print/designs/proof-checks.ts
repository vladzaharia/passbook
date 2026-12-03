import { expect } from 'vitest';
import { DOT_MM } from '../check-types.ts';
import type { layoutScene } from '../layout.ts';

type Scene = ReturnType<typeof layoutScene>;

const TRUNCATED = /…|\.\.\.|\+\s?\d+\s+more/i;

/** Door-code module sizes drawn on one page, in whole dots. */
const doorDots = (items: unknown): number[] => {
  const out: number[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      const o = n as { type?: string; role?: string; module?: number };
      if (o.type === 'code' && o.role === 'door' && o.module !== undefined)
        out.push(Math.round(o.module / DOT_MM));
      Object.values(o).forEach(walk);
    }
  };
  walk(items);
  return out;
};

/** No face carries an ellipsis or a "+N more" line. */
export function expectNoTruncation(scene: Scene, label: string): void {
  for (const [i, page] of scene.pages.entries())
    expect(
      TRUNCATED.test(JSON.stringify(page.items)),
      `${label} page ${i} (${page.face}): truncated`,
    ).toBe(false);
}

/** Expected door-code module size in whole dots, per size then face (`back` of a two-sided card, `solo` for a single-sided one). */
export type DoorDotsTable = Record<string, Partial<Record<string, number>>>;

/** Every face draws the code at the module size the design's table states, in whole dots; a face the table omits draws none. */
export function expectDoorDots(
  table: DoorDotsTable,
  size: string,
  scene: Scene,
  label: string,
): void {
  let checked = 0;
  for (const [i, page] of scene.pages.entries()) {
    const face = scene.pages.length === 1 ? 'solo' : page.face;
    const want = table[size]?.[face];
    expect(doorDots(page.items), `${label} page ${i} (${face}): QR dots per module`).toEqual(
      want === undefined ? [] : [want],
    );
    if (want !== undefined) checked += 1;
  }
  expect(checked, `${label}: a face with a code`).toBeGreaterThan(0);
}
