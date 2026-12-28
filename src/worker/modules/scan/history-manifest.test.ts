import { describe, expect, it } from 'vitest';
import { manifestOf, snapshotManifest } from './history-manifest.ts';
import { type ManifestCache, manifestCacheKey } from './repo-template-manifests.ts';

const key = manifestCacheKey({ orgId: 'org', templateId: 'template', version: 'v1' });
const raw = JSON.stringify({ scan: { actions: [{ label: 'Check in' }] } });

function read(cache: ManifestCache) {
  const source = manifestOf(cache, 'org', 'template', 'v1');
  if (!source) throw new Error('Missing history manifest');
  return source;
}

describe('history manifest snapshots', () => {
  it('reuses one deeply frozen snapshot per request and scoped version', () => {
    const cache: ManifestCache = new Map([[key, raw]]);
    const source = read(cache);
    expect(read(cache)).toBe(source);
    expect(snapshotManifest(source)).toBe(source);
    expect(read(new Map(cache))).not.toBe(source);
    expect(manifestOf(cache, 'other', 'template', 'v1')).toBeNull();
    expect(manifestOf(cache, 'org', 'other', 'v1')).toBeNull();
    expect(manifestOf(cache, 'org', 'template', 'v2')).toBeNull();
    expect(Object.isFrozen(source)).toBe(true);
    expect(Object.isFrozen(source.manifest)).toBe(true);
    expect(Object.isFrozen(source.manifest.scan?.actions)).toBe(true);
    expect(Object.isFrozen(source.manifest.scan?.actions[0])).toBe(true);
  });

  it('rejects missing and malformed entries even after a successful lookup', () => {
    const cache: ManifestCache = new Map([[key, raw]]);
    read(cache);
    for (const invalid of [null, '', '{', '[]', 'null', '42']) {
      cache.set(key, invalid);
      expect(manifestOf(cache, 'org', 'template', 'v1')).toBeNull();
    }
    cache.set(key, '{}');
    expect(read(cache).manifest).toEqual({});
    expect(manifestOf(cache, 'org', null, 'v1')).toBeNull();
    expect(manifestOf(cache, 'org', 'template', null)).toBeNull();
  });

  it.each([false, true])('copies caller inputs with shallow freeze set to %s', (freeze) => {
    const source = structuredClone(read(new Map([[key, raw]])));
    if (freeze) {
      Object.freeze(source.manifest);
      Object.freeze(source);
    }
    const copy = snapshotManifest(source);
    const action = source.manifest.scan?.actions[0];
    if (!action) throw new Error('Missing action');
    action.label = 'Changed';
    expect(copy?.manifest.scan?.actions[0]?.label).toBe('Check in');
  });
});
