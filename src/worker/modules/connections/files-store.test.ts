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

  it('round-trips summary, pages and refs under one data key', async () => {
    const summary = {
      columns: [],
      preview: { header: ['a'], rows: [['1']] },
      sheets: [],
      idCandidates: ['a'],
    };
    await store.putSummary(kit.sctx, 'o1', 'f1', summary);
    expect(await store.readSummary(kit.sctx, 'o1', 'f1')).toEqual(summary);
    const entries = [
      { ref: 'r1', record: { a: '1' } },
      { ref: 'r2', record: { a: '2' } },
    ] as never;
    const { refs } = await store.writeRows(kit.sctx, 'o1', 'f1', 'b1', entries);
    expect(await store.readPage(kit.sctx, 'o1', 'f1', 'b1', 0)).toEqual(entries);
    expect((await store.readRefs(kit.sctx, 'o1', 'f1', 'b1'))?.map((r) => r.ref)).toEqual(
      refs.map((r) => r.ref),
    );
    const keys = await kit.env.DB.prepare(
      "SELECT count(*) AS n FROM connection_file_keys WHERE file_id = 'f1'",
    ).first<{ n: number }>();
    expect(keys?.n).toBe(1);
  });

  it('refuses an object moved to another part of the same file', async () => {
    await store.putSummary(kit.sctx, 'o1', 'f1', {
      columns: [],
      preview: { header: [], rows: [] },
      sheets: [],
      idCandidates: [],
    });
    await store.writeRows(kit.sctx, 'o1', 'f1', 'b1', [{ ref: 'r1', record: {} }] as never);
    const base = 'uploads/connection-files/o1/f1/';
    const copy = async (from: string, to: string) => {
      const raw = await kit.env.BUCKET.get(base + from);
      await kit.env.BUCKET.put(base + to, await (raw as R2ObjectBody).arrayBuffer());
    };
    await copy('rows/b1/refs.json', 'rows/b1/0.json');
    await expect(store.readPage(kit.sctx, 'o1', 'f1', 'b1', 0)).rejects.toMatchObject({
      code: 'CONNECTION_FILE_UNREADABLE',
    });
    await copy('rows/b1/0.json', 'rows/b1/1.json');
    await copy('summary.json', 'rows/b1/refs.json');
    await expect(store.readRefs(kit.sctx, 'o1', 'f1', 'b1')).rejects.toMatchObject({
      code: 'CONNECTION_FILE_UNREADABLE',
    });
  });

  it('refuses a legacy plain object and removes the key with the file', async () => {
    await kit.env.BUCKET.put('uploads/connection-files/o1/f9/source', new Uint8Array([1, 2, 3]));
    await expect(store.readSource(kit.sctx, 'o1', 'f9')).rejects.toMatchObject({
      code: 'CONNECTION_FILE_UNREADABLE',
    });
    await store.putSource(kit.sctx, 'o1', 'f1', new Uint8Array([1]));
    await store.deleteFileObjects(kit.sctx, 'o1', 'f1');
    const keys = await kit.env.DB.prepare(
      "SELECT count(*) AS n FROM connection_file_keys WHERE file_id = 'f1'",
    ).first<{ n: number }>();
    expect(keys?.n).toBe(0);
  });
});
