import { expect } from 'vitest';
import { DOT_MM } from '../check-types.ts';
import { facesOf } from '../frames.ts';
import type { layoutScene } from '../layout.ts';
import type { PrintDesign } from '../schema.ts';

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

/** Every face that carries the code draws it at the frame's module size, in whole dots. */
export function expectDoorDots(
  design: PrintDesign,
  size: string,
  scene: Scene,
  label: string,
): void {
  let checked = 0;
  for (const [i, page] of scene.pages.entries()) {
    const frame = facesOf(design).find((f) => f.size === size && f.face === page.face);
    const code = frame?.frame.slots?.find((s) => s.type === 'code');
    if (code?.type !== 'code') continue;
    expect(doorDots(page.items), `${label} page ${i} (${page.face}): QR dots per module`).toEqual([
      code.dots,
    ]);
    checked += 1;
  }
  expect(checked, `${label}: a face with a code`).toBeGreaterThan(0);
}
