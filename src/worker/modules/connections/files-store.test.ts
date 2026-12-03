import { beforeEach, describe, expect, it } from 'vitest';
import * as store from './files-store.ts';
import { type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});

describe('files-store sealing', () => {
  it('stores no plaintext and round-trips every part', async () => {
    const bytes = new TextEncoder().encode('name,email\nAda,ada@example.com\n');
    await store.putSource(kit.sctx, 'o1', 'f1', bytes);
    const raw = await kit.env.BUCKET.get('uploads/connection-files/o1/f1/source');
    const stored = new Uint8Array(await (raw as R2ObjectBody).arrayBuffer());
    expect(new TextDecoder().decode(stored)).not.toContain('ada@example.com');
    expect(await store.readSource(kit.sctx, 'o1', 'f1')).toEqual(bytes);
  });

  it('binds an object to its org and file', async () => {
    await store.putSource(kit.sctx, 'o1', 'f1', new Uint8Array([1, 2, 3]));
    const raw = await kit.env.BUCKET.get('uploads/connection-files/o1/f1/source');
    await kit.env.BUCKET.put(
      'uploads/connection-files/o1/f2/source',
      await (raw as R2ObjectBody).arrayBuffer(),
    );
    await expect(store.readSource(kit.sctx, 'o1', 'f2')).rejects.toThrow();
  });
});
