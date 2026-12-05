import { beforeAll, describe, expect, it } from 'vitest';
import { prepareScanRetentionDelete } from '../scan/scan-retention-proof.ts';
import { ensureCredentialRefKeyset, requireCredentialRefKeyset } from './credential-keyset.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { deleteObjects, deletePassRows } from './repo-ops-retention.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
  await ensureCredentialRefKeyset(kit.env.DB, kit.env);
});

describe('pass purge', () => {
  it('deletes the composed artwork with the pass', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const prefix = passArtPrefix(pass.orgId, pass.id);
    for (const name of ['a@2x.png', 'b@2x.png', 'b@3x.png'])
      await kit.env.BUCKET.put(`${prefix}${name}`, new Uint8Array([1]));
    const other = `${passArtPrefix(pass.orgId, 'another-pass')}a@2x.png`;
    await kit.env.BUCKET.put(other, new Uint8Array([1]));
    const removed = await deletePassRows(
      kit.env.DB,
      pass,
      await prepareScanRetentionDelete(kit.env, pass),
      await requireCredentialRefKeyset(kit.env.DB, kit.env),
      { testBefore: pass.createdAt + 1, lifecycleGeneration: 0 },
    );
    expect(removed.objectKeys).toContain(prefix);
    await deleteObjects(kit.env.BUCKET, removed.objectKeys);
    expect((await kit.env.BUCKET.list({ prefix })).objects).toEqual([]);
    expect(await kit.env.BUCKET.head(other)).not.toBeNull();
  });
});
