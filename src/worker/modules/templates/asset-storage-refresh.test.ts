import { describe, expect, it } from 'vitest';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { putVersionAsset } from './asset-storage.ts';

const NOW = 10 * 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

/** An R2 stand-in: `put` with `If-None-Match: *` refuses an existing key and keeps its upload time. */
function fakeBucket(initial?: { bytes: number[]; uploaded: number }) {
  const store = new Map<string, { bytes: Uint8Array; uploaded: number }>();
  if (initial) store.set('k', { bytes: new Uint8Array(initial.bytes), uploaded: initial.uploaded });
  const puts: { conditional: boolean }[] = [];
  const bucket = {
    async put(key: string, bytes: Uint8Array, opts?: { onlyIf?: Headers }) {
      const conditional = opts?.onlyIf?.get('If-None-Match') === '*';
      puts.push({ conditional });
      if (conditional && store.has(key)) return null;
      store.set(key, { bytes, uploaded: NOW });
      return {};
    },
    async get(key: string) {
      const o = store.get(key);
      return o && { uploaded: new Date(o.uploaded), arrayBuffer: async () => o.bytes.buffer };
    },
  };
  return { bucket, store, puts };
}

const ctxOf = (bucket: unknown) =>
  ({ env: { BUCKET: bucket }, clock: { now: () => NOW } }) as unknown as ServiceContext;

describe('putVersionAsset', () => {
  it('rewrites an identical object older than an hour, so the orphan sweep restarts its clock', async () => {
    const { bucket, store } = fakeBucket({ bytes: [1, 2], uploaded: NOW - 2 * HOUR });
    await putVersionAsset(ctxOf(bucket), 'k', new Uint8Array([1, 2]));
    expect(store.get('k')?.uploaded).toBe(NOW);
  });

  it('leaves a recent identical object alone', async () => {
    const { bucket, store, puts } = fakeBucket({ bytes: [1, 2], uploaded: NOW - HOUR / 2 });
    await putVersionAsset(ctxOf(bucket), 'k', new Uint8Array([1, 2]));
    expect(store.get('k')?.uploaded).toBe(NOW - HOUR / 2);
    expect(puts).toHaveLength(1);
  });

  it('never rewrites an object with different bytes', async () => {
    const { bucket, store } = fakeBucket({ bytes: [9], uploaded: NOW - 2 * HOUR });
    await expect(
      putVersionAsset(ctxOf(bucket), 'k', new Uint8Array([1, 2])),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(store.get('k')?.uploaded).toBe(NOW - 2 * HOUR);
  });

  it('writes a new object once', async () => {
    const { bucket, puts } = fakeBucket();
    await putVersionAsset(ctxOf(bucket), 'k', new Uint8Array([1]));
    expect(puts).toHaveLength(1);
  });
});
