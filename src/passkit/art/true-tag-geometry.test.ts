import { describe, expect, it } from 'vitest';
import { importGraph } from '../../../test/helpers/import-graph.ts';

describe('true-tag-geometry', () => {
  it('imports no signer, rasteriser or node drawer, so the web bundle stays small', () => {
    const files = [...importGraph(`${import.meta.dirname}/true-tag-geometry.ts`)];
    const bad = files.filter((f) => /\/sign\/|\/raster\.|\/draw-node\./.test(f));
    expect(bad).toEqual([]);
  });
});
