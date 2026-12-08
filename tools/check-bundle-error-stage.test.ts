import { describe, expect, it } from 'vitest';
import {
  ERROR_RIG_BUDGET_BYTES,
  ERROR_RIG_MARKER,
  ERROR_SCENE_BUDGET_BYTES,
  errorStageAssets,
} from './check-bundle.ts';

function noise(length: number): string {
  let seed = 1;
  return Array.from({ length }, () => {
    seed = (seed * 48271) % 2147483647;
    return String.fromCharCode(33 + (seed % 90));
  }).join('');
}

const rig = `g.${ERROR_RIG_MARKER};globalThis.${ERROR_RIG_MARKER}={};`;
const scene = (slug: string) => `e.scene(\`${slug}\`,{});`;

describe('check-bundle: error stage', () => {
  it('passes lazy chunks under budget and keeps them out of the entry', () => {
    const files: Record<string, string> = {
      '/assets/rig.js': rig,
      '/assets/a.js': scene('not-found'),
      '/assets/b.js': scene('offline'),
      '/assets/index.js': 'x',
    };
    const out = errorStageAssets((u) => files[u] ?? '', Object.keys(files), ['/assets/index.js']);
    expect(out.errors).toEqual([]);
    expect(Object.keys(out.scenes).sort()).toEqual(['not-found', 'offline']);
  });

  it('fails a scene or rig chunk in the entry, over budget, or sharing a chunk', () => {
    const files: Record<string, string> = {
      '/assets/index.js': rig + scene('gone'),
      '/assets/big.js': scene('offline') + noise(ERROR_SCENE_BUDGET_BYTES * 3),
      '/assets/two.js': scene('sign-in') + scene('stale-app'),
      '/assets/rig.js': rig + noise(ERROR_RIG_BUDGET_BYTES * 3),
    };
    const errors = errorStageAssets((u) => files[u] ?? '', Object.keys(files), [
      '/assets/index.js',
    ]).errors;
    expect(errors.some((e) => e.includes('in the entry'))).toBe(true);
    expect(errors.some((e) => e.includes('scene offline') && e.includes('exceeds'))).toBe(true);
    expect(errors.some((e) => e.includes('rig gzip') && e.includes('exceeds'))).toBe(true);
    expect(errors.some((e) => e.includes('sign-in+stale-app'))).toBe(true);
  });

  it('fails a rig chunk that only reads the host, as when installHost is dropped', () => {
    const files: Record<string, string> = {
      '/assets/rig.js': `g.${ERROR_RIG_MARKER};if(!g.${ERROR_RIG_MARKER})throw 1;`,
    };
    const out = errorStageAssets((u) => files[u] ?? '', Object.keys(files), []);
    expect(out.errors.some((e) => e.includes('installs ErrorStageHost'))).toBe(true);
  });

  it('reports a build with no rig chunk', () => {
    const out = errorStageAssets(() => '', ['/assets/index.js'], []);
    expect(out.errors).toEqual(['error stage: no chunk carries the Buddy rig']);
  });
});
