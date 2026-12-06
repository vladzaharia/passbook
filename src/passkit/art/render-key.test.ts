import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';
import { type ArtRender, artKey, liveCodeArtworkKey } from './render.ts';
import type { ArtManifest } from './schema.ts';

const shape = vi.hoisted(() => ({ width: '3' }));
vi.mock('../../shared/live-code-mark.ts', async (load) => {
  const real = await load<typeof import('../../shared/live-code-mark.ts')>();
  return {
    ...real,
    liveCodeSvg: (spec: Parameters<typeof real.liveCodeSvg>[0]) => ({
      ...real.liveCodeSvg(spec),
      kids: [{ tag: 'path', a: { d: 'M0 0L1 1', strokeWidth: shape.width } }],
    }),
  };
});

const png = new Uint8Array([1, 2, 3]);
const mark = { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: [255, 255, 255] as const };
const render: ArtRender = {
  art: { layers: [{ fallback: { kind: 'initials' } }] } as unknown as ArtManifest,
  colors: { background: [0, 0, 0], foreground: [255, 255, 255], label: [255, 255, 255] },
  name: 'A B',
  base: { 2: png, 3: png },
  photo: null,
  liveCode: { ...mark, ink: [255, 255, 255] },
};
const keys = async () => [
  await artKey(render),
  await liveCodeArtworkKey({ base: render.base, mark: { ...mark, ink: [255, 255, 255] } }),
];

describe('art keys and the mark geometry', () => {
  it('change when the shared mark geometry changes', async () => {
    const before = await keys();
    shape.width = '4';
    const after = await keys();
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });
});
